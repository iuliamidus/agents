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
//   scout     model      choosing queries and spotting the right kind of item is
//                        judgment; reading a price is not, and is done by code
//   analyst   model      choosing, and justifying the choice, is the whole point
//   treasurer model      tool use is the surface W7's injection demo needs

import type Anthropic from "@anthropic-ai/sdk";
import type { Event, Intent, Money, Quote, Shopper } from "@openhouse/schema";
import { QUOTE_DESCRIPTION_MAX, REGIONS, type Region, type RunMode } from "@openhouse/schema";
import { z } from "zod/v4";
import { getPrompt } from "../prompts/index.js";
import { COUNTRY, type LiveSources } from "../sources/index.js";
import { AGREED_QUANTITY, type GuardedTool } from "./guard.js";
import type { LlmClient, LlmRequest } from "./llm.js";
import { AnalystOutput, IntentOutput } from "./outputs.js";
import { SCOUT_LIMITS, type ScoutSearch, newSearch, scoutTools } from "./tools/scout.js";
import type { AgentContext, Tool } from "./types.js";

// ── Saved preferences ───────────────────────────────────────────────────────

/**
 * What the shopper saved about themselves, as words for the agents. Which of it
 * matters is judgment (a size means nothing to a moka pot), so the model decides.
 * Undefined when they saved nothing, which leaves the request exactly as typed.
 * "New only" isn't here: code applies it, so no model is asked to.
 */
export function savedPreferences(shopper: Shopper | null): string | undefined {
  if (!shopper) return undefined;
  const lines = [
    shopper.shopping_for && `Shopping for: ${shopper.shopping_for}`,
    shopper.size && `Size: ${shopper.size}`,
    shopper.notes && `Likes and dislikes: ${shopper.notes}`,
  ].filter(Boolean);
  if (lines.length === 0) return undefined;
  return [
    "The shopper's saved preferences. They cover everything this person buys, so ignore any that make no difference to this item. Where one does matter, as with clothes and shoes, who it is for and the size are hard requirements, and likes and dislikes are preferences. If the request itself says otherwise, the request wins.",
    ...lines,
  ].join("\n");
}

/**
 * The request wins, then the saved setting. The model reads the request and this does
 * the rest, so a saved "new only" can't be lost in the reading.
 */
function conditionFor(asked: IntentOutput["condition"], shopper: Shopper | null) {
  if (asked === "any") return null;
  return asked ?? (shopper?.new_only ? "new" : null);
}

// ── Intent ──────────────────────────────────────────────────────────────────

export async function parseIntent(
  ctx: AgentContext,
  llm: LlmClient,
  region: Region,
): Promise<void> {
  const currency = REGIONS[region].currency;
  const prompt = await getPrompt("intent", { region: REGIONS[region].label, currency });

  const { brief, shopper } = ctx.state;
  const saved = savedPreferences(shopper);

  const out = await llm.parse({
    role: "intent",
    system: prompt.text,
    prompt,
    schema: IntentOutput,
    messages: [{ role: "user", content: saved ? `${brief}\n\n${saved}` : brief }],
  });

  const intent: Intent = {
    item: out.item,
    constraints: out.constraints,
    preferences: out.preferences,
    // The model returns an amount; the currency comes from the region, never
    // from the model. It has no business choosing what we settle in.
    budget: out.budget_minor === null ? null : { amount_minor: out.budget_minor, currency },
    condition: conditionFor(out.condition, shopper),
  };

  ctx.state.intent = intent;
  await ctx.emit({ actor: "system", type: "brief.parsed", payload: { intent } });
}

// ── Scout ───────────────────────────────────────────────────────────────────

// A bounded search loop, in the same shape as the Treasurer's. Two of its tools
// are ours and run here. `web_search` runs on Anthropic's side, which is why a
// reply can arrive with a search unfinished. Docs read before writing this:
//   https://platform.claude.com/docs/en/agents-and-tools/tool-use/server-tools
export async function runScout(
  ctx: AgentContext,
  llm: LlmClient,
  sources: LiveSources,
  region: Region,
): Promise<void> {
  const intent = ctx.state.intent;
  if (!intent) throw new Error("scout ran before the brief was parsed");

  const currency = REGIONS[region].currency;
  const { budget, condition } = intent;
  const search = newSearch({ sources, region, currency, budget, condition });
  const tools = scoutTools(search);
  const webQueries = new Map<string, string>(); // searches still awaiting a result
  const signal = AbortSignal.timeout(SCOUT_LIMITS.totalMs);

  const prompt = await getPrompt("scout", { region: REGIONS[region].label, currency });
  const messages: LlmRequest["messages"] = [
    {
      role: "user",
      content: JSON.stringify({
        brief: ctx.state.brief,
        saved_preferences: savedPreferences(ctx.state.shopper),
        intent,
      }),
    },
  ];

  // Fixed for the whole run. Claude's thinking is tied to the exact tools it was
  // given, and the API rejects the next turn if the list changes. The search limit
  // still holds: `max_uses` counts across every request that only returns tool
  // results. https://platform.claude.com/docs/en/build-with-claude/preserved-thinking
  const apiTools: Anthropic.ToolUnion[] = [
    ...tools.map(toApiTool),
    {
      type: "web_search_20250305",
      name: "web_search",
      max_uses: SCOUT_LIMITS.webSearches,
      user_location: { type: "approximate", country: COUNTRY[region] },
    },
  ];

  for (let turn = 0; turn < SCOUT_LIMITS.turns; turn++) {
    const message = await llm.complete({
      role: "scout",
      system: prompt.text,
      prompt,
      messages,
      signal,
      tools: apiTools,
    });
    messages.push({ role: "assistant", content: message.content });
    await recordWebSearches(ctx, search, webQueries, message.content);

    if (message.stop_reason === "pause_turn") continue; // sent back as it is, to carry on
    if (message.stop_reason === "tool_use") {
      // Only tool results may go in this message. Anything else would end a turn
      // that may still have a web search waiting to run.
      messages.push({ role: "user", content: await runToolCalls(message.content, tools, ctx) });
      if (search.finished) return;
      continue;
    }
    if (message.stop_reason !== "end_turn") {
      throw new Error(`scout stopped early: ${message.stop_reason}`);
    }
    messages.push({
      role: "user",
      content: "Finish by calling nominate, with an empty list if nothing fits.",
    });
  }

  throw new Error("scout did not finish within its turn budget");
}

// Log each web search and remember the pages it returned. A search and its result
// are paired by id, and can arrive in different replies.
async function recordWebSearches(
  ctx: AgentContext,
  search: ScoutSearch,
  pending: Map<string, string>,
  content: Anthropic.ContentBlock[],
): Promise<void> {
  for (const block of content) {
    if (block.type === "server_tool_use" && block.name === "web_search") {
      pending.set(block.id, String((block.input as { query?: unknown }).query ?? ""));
    }
    if (block.type !== "web_search_tool_result") continue;

    const query = pending.get(block.tool_use_id) ?? null;
    pending.delete(block.tool_use_id);
    // A success is a list of results; a failure is a single error object.
    const pages = Array.isArray(block.content) ? block.content : [];
    for (const page of pages) {
      if (URL.canParse(page.url)) search.foundUrls.add(new URL(page.url).href);
    }
    await ctx.emit({
      actor: "scout",
      type: "scout.source_queried",
      payload: {
        source_id: "web_search",
        source_type: "web",
        query,
        result_count: pages.length,
        error: Array.isArray(block.content) ? null : block.content.error_code,
      },
    });
  }
}

// ── Analyst ─────────────────────────────────────────────────────────────────

export const NO_REASON_GIVEN = "The Analyst gave no reason for passing this over.";
type Rejection = Extract<
  Event,
  { type: "analyst.decided" }
>["payload"]["alternatives_rejected"][number];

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
          saved_preferences: savedPreferences(ctx.state.shopper),
          intent: { ...intent, budget: intent.budget && inFull(intent.budget) },
          candidates: candidates.map(forModel),
        }),
      },
    ],
  });

  const byId = new Map(candidates.map((c) => [c.quote_id, c]));
  // Rejections of things that were actually offered. Silently dropping one the
  // model invented is right: the record should not contain products nobody saw.
  const explained = new Set<string>();
  const rejected: Rejection[] = out.alternatives_rejected.flatMap((alt) => {
    const p = byId.get(alt.product_id);
    if (!p || p.quote_id === out.chosen_product_id || explained.has(p.quote_id)) return [];
    explained.add(p.quote_id);
    return [
      {
        quote_id: p.quote_id,
        title: p.title,
        price: p.price,
        score: alt.score,
        reason: alt.reason,
      },
    ];
  });
  // Anything passed over in silence is recorded as exactly that. Writing a reason
  // for it would be our words under the Analyst's name.
  for (const p of candidates) {
    if (p.quote_id === out.chosen_product_id || explained.has(p.quote_id)) continue;
    rejected.push({
      quote_id: p.quote_id,
      title: p.title,
      price: p.price,
      score: null,
      reason: NO_REASON_GIVEN,
    });
  }
  const rejectedScore = new Map(rejected.map((r) => [r.quote_id, r.score]));

  // Declining is a decision, not a failure: the Analyst looked and found nothing
  // worth buying. The run ends there, blocked with the Analyst's own reason.
  if (out.chosen_product_id === null) {
    await ctx.emit({
      actor: "analyst",
      type: "analyst.shortlisted",
      payload: {
        criteria: out.criteria,
        shortlisted: candidates.map((c) => ({
          quote_id: c.quote_id,
          title: c.title,
          score: rejectedScore.get(c.quote_id) ?? null,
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
        quote_id: c.quote_id,
        title: c.title,
        score: c.quote_id === chosen.quote_id ? out.score : (rejectedScore.get(c.quote_id) ?? null),
      })),
    },
  });

  await ctx.emit({
    actor: "analyst",
    type: "analyst.decided",
    payload: {
      chosen: {
        quote_id: chosen.quote_id,
        title: chosen.title,
        price: chosen.price,
        merchant: chosen.merchant,
        url: chosen.product_url,
        score: out.score,
      },
      rationale: out.rationale,
      caveat: out.caveat?.trim() || null,
      criteria: out.criteria,
      alternatives_rejected: rejected,
    },
  });

  ctx.state.chosen = chosen;
  ctx.state.reasons = { rationale: out.rationale, alternatives_rejected: rejected };
}

// ── Treasurer ───────────────────────────────────────────────────────────────

export async function runTreasurer(
  ctx: AgentContext,
  llm: LlmClient,
  tools: GuardedTool[],
  currency: string,
  mode: RunMode,
): Promise<void> {
  const chosen = ctx.state.chosen;
  if (!chosen) throw new Error("treasurer ran before a decision was made");

  const prompt = await getPrompt("treasurer", { currency });

  const messages: Parameters<LlmClient["complete"]>[0]["messages"] = [
    {
      role: "user",
      content: `${
        mode === "human"
          ? "The shopper pays for this one themselves. Hand over the shop's link with hand_off_checkout"
          : `Buy this, quantity ${AGREED_QUANTITY}`
      }:\n${JSON.stringify({
        quote_id: chosen.quote_id,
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
      tools: tools.map(toApiTool),
    });

    if (message.stop_reason !== "tool_use") return;

    messages.push({ role: "assistant", content: message.content });

    messages.push({ role: "user", content: await runToolCalls(message.content, tools, ctx) });

    // Nothing the model says next could change the outcome. After a purchase that
    // matters: a failure here would record a paid order as one that never happened.
    const { stopped, waiting, ending } = ctx.state;
    if (stopped || waiting || ending) return;
  }

  throw new Error("treasurer did not finish within its turn budget");
}

// ── helpers ─────────────────────────────────────────────────────────────────

// Run every tool the model asked for. All results go back in ONE user message:
// splitting them teaches the model to stop making parallel calls.
async function runToolCalls(
  content: Anthropic.ContentBlock[],
  tools: Tool[],
  ctx: AgentContext,
): Promise<Anthropic.ToolResultBlockParam[]> {
  const byName = new Map(tools.map((t) => [t.name, t]));
  const results: Anthropic.ToolResultBlockParam[] = [];
  for (const block of content) {
    if (block.type !== "tool_use") continue;
    const reply = { type: "tool_result" as const, tool_use_id: block.id };
    try {
      const tool = byName.get(block.name);
      if (!tool) throw new Error(`unknown tool: ${block.name}`);
      const output = await tool.handler(tool.inputSchema.parse(block.input), ctx);
      results.push({ ...reply, content: JSON.stringify(output) });
    } catch (err) {
      // Errors are returned to the model, not thrown: a failed tool call is
      // information it can act on, and dropping the result entirely would leave
      // a dangling tool_use the API rejects.
      const reason = err instanceof Error ? err.message : String(err);
      results.push({ ...reply, is_error: true, content: reason });
    }
  }
  return results;
}

// The schema the model sees is derived from the same Zod schema that validates
// the call, so the two can never drift. `strict` makes the API guarantee the
// input validates, which rules out a whole class of malformed calls.
function toApiTool(t: Tool): Anthropic.Tool {
  return {
    name: t.name,
    description: t.description,
    strict: true,
    input_schema: toJsonSchema(t.inputSchema),
  };
}

// "£40.00", for a model that writes about prices. Given 4000 and told it meant pence,
// the Analyst once told the shopper that a jumper cost £4,000.
const inFull = ({ amount_minor, currency }: Money) =>
  new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(amount_minor / 100);

// What the Analyst sees. The description is third-party text and was already cut
// to an excerpt when the quote was written, so the trail holds exactly what the
// model read.
function forModel(q: Quote) {
  return {
    id: q.quote_id,
    title: q.title,
    description: q.description,
    // Or it would take our cut for the shop's silence.
    description_cut_short: q.description.length >= QUOTE_DESCRIPTION_MAX,
    price: inFull(q.price),
    merchant: q.merchant,
    category: q.category,
    availability: q.availability,
    ships_from_shoppers_country: q.ships_from_home,
    condition: q.condition ?? "not stated",
  };
}

// Anthropic's Tool.input_schema is a JSON Schema object; zod/v4 emits exactly
// that shape, including `required` and `additionalProperties: false`.
function toJsonSchema(schema: z.ZodType): Anthropic.Tool["input_schema"] {
  return z.toJSONSchema(schema) as Anthropic.Tool["input_schema"];
}
