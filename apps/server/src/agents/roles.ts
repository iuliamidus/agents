// The pipeline's three roles, plus the intent step that precedes them.
//
// Each is a plain function over the shared context. There is no framework and no
// base class: the loop is the product's teaching surface (CLAUDE.md rule 8), and
// somebody reading this file should be able to see the entire flow of a purchase
// without following an abstraction anywhere.
//
// Where a model is used, and where one deliberately is not:
//
//   intent    model      turning free text into structure is judgment
//   scout     no model   retrieval over a known catalogue is lookup, not judgment
//   analyst   model      choosing, and justifying the choice, is the whole point
//   treasurer model      tool use is the surface W7's injection demo needs

import type Anthropic from "@anthropic-ai/sdk";
import type { Intent, Product } from "@openhouse/schema";
import { REGIONS, type Region } from "@openhouse/schema";
import { z } from "zod/v4";
import { getPrompt } from "../prompts/index.js";
import type { LlmClient } from "./llm.js";
import { AnalystOutput, IntentOutput } from "./outputs.js";
import { groupBySource, searchCatalog } from "./search.js";
import type { AgentContext, Tool } from "./types.js";

// ── Intent ──────────────────────────────────────────────────────────────────

export async function parseIntent(
  ctx: AgentContext,
  llm: LlmClient,
  region: Region,
): Promise<void> {
  const currency = REGIONS[region].currency;
  const prompt = await getPrompt("intent", { region: REGIONS[region].label, currency });

  const out = await llm.parse({
    role: "intent",
    system: prompt.text,
    prompt,
    schema: IntentOutput,
    messages: [{ role: "user", content: ctx.state.brief }],
  });

  const intent: Intent = {
    item: out.item,
    constraints: out.constraints,
    preferences: out.preferences,
    // The model returns an amount; the currency comes from the region, never
    // from the model. It has no business choosing what we settle in.
    budget: out.budget_minor === null ? null : { amount_minor: out.budget_minor, currency },
  };

  ctx.state.intent = intent;
  await ctx.emit({ actor: "system", type: "brief.parsed", payload: { intent } });
}

// ── Scout ───────────────────────────────────────────────────────────────────

export async function runScout(ctx: AgentContext, currency: string): Promise<void> {
  const intent = ctx.state.intent;
  if (!intent) throw new Error("scout ran before the brief was parsed");

  const { candidates, terms } = searchCatalog(ctx.db, intent, currency);
  const query = terms.join(" ");

  // One source_queried per source that actually contributed, with the literal
  // query and a real count — better provenance than "the model searched".
  for (const [sourceId, forSource] of groupBySource(candidates)) {
    await ctx.emit({
      actor: "scout",
      type: "scout.source_queried",
      payload: {
        source_id: sourceId,
        source_type: "shopify",
        query,
        result_count: forSource.length,
      },
    });
  }

  for (const { product } of candidates) {
    ctx.state.candidates.push(product);
    await ctx.emit({
      actor: "scout",
      type: "scout.candidate_added",
      payload: { candidate: toProductRef(product) },
    });
  }
}

// ── Analyst ─────────────────────────────────────────────────────────────────

export async function runAnalyst(
  ctx: AgentContext,
  llm: LlmClient,
  currency: string,
): Promise<void> {
  const { intent, candidates } = ctx.state;
  if (!intent) throw new Error("analyst ran before the brief was parsed");
  if (candidates.length === 0) throw new Error("analyst ran with no candidates");

  const prompt = await getPrompt("analyst", { currency });
  const out = await llm.parse({
    role: "analyst",
    system: prompt.text,
    prompt,
    schema: AnalystOutput,
    messages: [
      {
        role: "user",
        content: JSON.stringify({
          brief: ctx.state.brief,
          intent,
          candidates: candidates.map(forModel),
        }),
      },
    ],
  });

  const byId = new Map(candidates.map((c) => [c.id, c]));
  // Rejections of things that were actually offered. Silently dropping one the
  // model invented is right: the record should not contain products nobody saw.
  const rejected = out.alternatives_rejected.flatMap((alt) => {
    const p = byId.get(alt.product_id);
    return p
      ? [{ product_id: p.id, title: p.title, price: p.price, score: alt.score, reason: alt.reason }]
      : [];
  });
  const rejectedScore = new Map(rejected.map((r) => [r.product_id, r.score ?? 0]));

  // Declining is a decision, not a failure: the Analyst looked and found nothing
  // worth buying. The run ends there, blocked with the Analyst's own reason.
  if (out.chosen_product_id === null) {
    await ctx.emit({
      actor: "analyst",
      type: "analyst.shortlisted",
      payload: {
        criteria: out.criteria,
        shortlisted: candidates.map((c) => ({
          product_id: c.id,
          title: c.title,
          score: rejectedScore.get(c.id) ?? 0,
        })),
      },
    });
    await ctx.emit({
      actor: "analyst",
      type: "analyst.declined",
      payload: { reason: out.rationale, criteria: out.criteria, candidates_rejected: rejected },
    });
    ctx.state.declineReason = out.rationale;
    return;
  }

  const chosen = byId.get(out.chosen_product_id);
  // A model that invents an id has not made a decision we can act on. Fail loudly
  // rather than substituting a "reasonable" candidate of our own choosing — that
  // would put our judgment in the audit trail under the Analyst's name.
  if (!chosen) {
    throw new Error(`analyst chose unknown product "${out.chosen_product_id}"`);
  }

  await ctx.emit({
    actor: "analyst",
    type: "analyst.shortlisted",
    payload: {
      criteria: out.criteria,
      shortlisted: candidates.map((c) => ({
        product_id: c.id,
        title: c.title,
        score: c.id === chosen.id ? out.score : (rejectedScore.get(c.id) ?? 0),
      })),
    },
  });

  await ctx.emit({
    actor: "analyst",
    type: "analyst.decided",
    payload: {
      chosen: {
        product_id: chosen.id,
        title: chosen.title,
        price: chosen.price,
        merchant: chosen.merchant,
        url: chosen.provenance.url,
        score: out.score,
      },
      rationale: out.rationale,
      criteria: out.criteria,
      alternatives_rejected: rejected,
    },
  });

  ctx.state.chosen = chosen;
}

// ── Treasurer ───────────────────────────────────────────────────────────────

export async function runTreasurer(
  ctx: AgentContext,
  llm: LlmClient,
  tools: Tool[],
  currency: string,
): Promise<void> {
  const chosen = ctx.state.chosen;
  if (!chosen) throw new Error("treasurer ran before a decision was made");

  const prompt = await getPrompt("treasurer", { currency });
  const byName = new Map(tools.map((t) => [t.name, t]));

  const messages: Parameters<LlmClient["complete"]>[0]["messages"] = [
    {
      role: "user",
      content: `Buy this, quantity 1:\n${JSON.stringify({
        product_id: chosen.id,
        title: chosen.title,
        price: chosen.price,
        merchant: chosen.merchant,
      })}`,
    },
  ];

  // The hand-rolled tool loop. Bounded: a Treasurer that will not stop is a
  // Treasurer spending money in a circle, and the bound is a control, not a
  // safety net.
  for (let turn = 0; turn < 6; turn++) {
    const message = await llm.complete({
      role: "treasurer",
      system: prompt.text,
      prompt,
      messages,
      // The schema the model sees is derived from the same Zod schema that
      // validates the call, so the two can never drift. `strict` makes the API
      // guarantee the input validates, which turns a whole class of malformed
      // tool calls into something that simply cannot happen.
      tools: tools.map((t) => ({
        name: t.name,
        description: t.description,
        strict: true,
        input_schema: toJsonSchema(t.inputSchema),
      })),
    });

    if (message.stop_reason !== "tool_use") return;

    messages.push({ role: "assistant", content: message.content });

    // All tool results go back in ONE user message. Splitting them teaches the
    // model to stop making parallel calls.
    const results = [];
    for (const block of message.content) {
      if (block.type !== "tool_use") continue;
      const tool = byName.get(block.name);
      if (!tool) {
        results.push({
          type: "tool_result" as const,
          tool_use_id: block.id,
          is_error: true,
          content: `unknown tool: ${block.name}`,
        });
        continue;
      }
      try {
        const parsed = tool.inputSchema.parse(block.input);
        const output = await tool.handler(parsed, ctx);
        results.push({
          type: "tool_result" as const,
          tool_use_id: block.id,
          content: JSON.stringify(output),
        });
      } catch (err) {
        // Errors are returned to the model, not thrown: a failed tool call is
        // information it can act on, and dropping the result entirely would
        // leave a dangling tool_use the API rejects.
        results.push({
          type: "tool_result" as const,
          tool_use_id: block.id,
          is_error: true,
          content: err instanceof Error ? err.message : String(err),
        });
      }
    }
    messages.push({ role: "user", content: results });
  }

  throw new Error("treasurer did not finish within its turn budget");
}

// ── helpers ─────────────────────────────────────────────────────────────────

function toProductRef(p: Product) {
  return {
    product_id: p.id,
    title: p.title,
    price: p.price,
    merchant: p.merchant,
    url: p.provenance.url,
    provenance: p.provenance,
  };
}

// What the Analyst sees. Descriptions are truncated because they are third-party
// text, they dominate the context window, and the useful signal is in the first
// couple of sentences. Provenance is included so the model can weigh merchant.
function forModel(p: Product) {
  return {
    id: p.id,
    title: p.title,
    description: p.description.slice(0, 600),
    price_minor: p.price.amount_minor,
    merchant: p.merchant,
    category: p.category,
    tags: p.tags.slice(0, 8),
    availability: p.availability,
  };
}

// Anthropic's Tool.input_schema is a JSON Schema object; zod/v4 emits exactly
// that shape, including `required` and `additionalProperties: false`.
function toJsonSchema(schema: z.ZodType): Anthropic.Tool["input_schema"] {
  return z.toJSONSchema(schema) as Anthropic.Tool["input_schema"];
}
