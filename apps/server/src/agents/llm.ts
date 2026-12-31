// The model seam. Same pattern as PaymentHandler and Fetcher: agents depend on
// an interface, tests inject a scripted implementation, and no test needs an API
// key, a network, or a budget.
//
// Docs read before writing this (CLAUDE.md rule 4): the Anthropic TypeScript
// SDK reference bundled with the claude-api skill.

import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { startObservation } from "@langfuse/tracing";
import type { Event } from "@openhouse/schema";
import type { z } from "zod/v4";
import type { ResolvedPrompt } from "../prompts/index.js";

// Per-role models. The Analyst reasons and its rationale is rendered verbatim in
// the demo, so it gets the strongest model; the Treasurer mostly shuffles
// structured data between tools. Env-overridable so a run can be re-priced
// without a code change.
export const MODELS = {
  // Scout runs a loop, re-reading its search results each turn, so it is where
  // tokens pile up. It picks queries and discards the wrong kind of item; the
  // careful comparison is the Analyst's.
  scout: process.env.OPENHOUSE_MODEL_SCOUT ?? "claude-sonnet-5-6",
  analyst: process.env.OPENHOUSE_MODEL_ANALYST ?? "claude-opus-5",
  treasurer: process.env.OPENHOUSE_MODEL_TREASURER ?? "claude-haiku-4-5",
  // Intent parsing is a system step, not an agent, but a misparsed budget or
  // deadline silently poisons every downstream decision — so it is worth the
  // strong model despite being one short call.
  intent: process.env.OPENHOUSE_MODEL_INTENT ?? "claude-opus-5",
} as const;

export type Role = keyof typeof MODELS;

// How hard each role thinks, for models that take the setting. It is most of what
// a person waits for. Scout's work is many small steps, and reading a brief is one
// short one, so a high setting costs time there and buys little. The Analyst
// compares about eight listings, which medium should be enough for: until
// 2026-12-30 it was high, and took 17 to 41 seconds of a run.
const EFFORT = { scout: "low", analyst: "medium", treasurer: "high", intent: "low" } as const;

// Claude 5-family models take adaptive thinking and `output_config.effort`.
// Haiku 4.5 predates both: it rejects `effort` outright and uses the older
// fixed-budget thinking form. One branch, kept explicit rather than hidden in a
// config map, because getting it wrong is a 400 at runtime.
function isClaude5Family(model: string): boolean {
  return /^claude-(opus-5|sonnet-5|fable-5|opus-4-[678]|sonnet-4-6)/.test(model);
}

export type ModelUsage = NonNullable<Extract<Event, { type: "model.called" }>["payload"]["usage"]>;
/** One request to a model. `usage` is null if it failed before saying. */
export interface ModelCall {
  model: string;
  usage: ModelUsage | null;
}

export interface LlmRequest {
  role: Role;
  system: string;
  messages: Anthropic.MessageParam[];
  tools?: Anthropic.ToolUnion[];
  /** Cuts the call off, for roles that work to a deadline. */
  signal?: AbortSignal;
  maxTokens?: number;
  /**
   * Which prompt produced this call. Recorded on the generation so a decision's
   * trail says which instructions were in force — "why did it decide that?" is
   * unanswerable otherwise.
   */
  prompt?: ResolvedPrompt;
  /** Told about the call once it is over, whether or not it worked. */
  onCall?: (call: ModelCall) => void;
}

export interface LlmClient {
  complete(req: LlmRequest): Promise<Anthropic.Message>;
  /**
   * Complete with a guaranteed JSON shape. Used where the result feeds a typed
   * event payload — the model's job there is to fill a schema, and letting it
   * choose the envelope only creates parsing failures to handle later.
   */
  parse<T>(req: LlmRequest & { schema: z.ZodType<T> }): Promise<T>;
}

export class AnthropicLlmClient implements LlmClient {
  constructor(private readonly client: Anthropic) {}

  async complete(req: LlmRequest): Promise<Anthropic.Message> {
    const model = MODELS[req.role];

    // Traced as a `generation` carrying model and token usage, which is what
    // lets Langfuse compute cost — so per-role Opus-vs-Haiku spend is a fact you
    // can read off a dashboard rather than a guess.
    const generation = startObservation(
      `${req.role}-completion`,
      { model, input: req.messages, ...promptLink(req.prompt) },
      { asType: "generation" },
    );
    let used: ModelUsage | null = null;

    try {
      const message = await this.client.messages.create(
        {
          model,
          max_tokens: req.maxTokens ?? 16000,
          system: req.system,
          messages: req.messages,
          ...(req.tools ? { tools: req.tools } : {}),
          ...(isClaude5Family(model)
            ? {
                thinking: { type: "adaptive" as const },
                output_config: { effort: EFFORT[req.role] },
              }
            : {}),
          // A loop resends everything so far on every turn; caching makes the
          // repeats cheap.
          ...(req.tools ? { cache_control: { type: "ephemeral" as const } } : {}),
        },
        { signal: req.signal },
      );

      used = countOf(message.usage);
      generation.update({ output: message.content, ...usageOf(message) }).end();

      return message;
    } catch (err) {
      generation
        .update({ level: "ERROR", statusMessage: err instanceof Error ? err.message : String(err) })
        .end();
      throw err;
    } finally {
      req.onCall?.({ model, usage: used });
    }
  }

  async parse<T>(req: LlmRequest & { schema: z.ZodType<T> }): Promise<T> {
    const model = MODELS[req.role];
    const generation = startObservation(
      `${req.role}-completion`,
      { model, input: req.messages, ...promptLink(req.prompt) },
      { asType: "generation" },
    );
    let used: ModelUsage | null = null;

    try {
      const response = await this.client.messages.parse({
        model,
        max_tokens: req.maxTokens ?? 16000,
        system: req.system,
        messages: req.messages,
        output_config: {
          format: zodOutputFormat(req.schema),
          ...(isClaude5Family(model) ? { effort: EFFORT[req.role] } : {}),
        },
        ...(isClaude5Family(model) ? { thinking: { type: "adaptive" as const } } : {}),
      });

      used = countOf(response.usage);

      // parsed_output is null when the model could not satisfy the schema. That
      // is a hard failure here, not something to paper over: every caller feeds
      // the result straight into a typed event payload.
      if (!response.parsed_output) {
        throw new Error(`${req.role}: model returned no output matching the required schema`);
      }

      generation.update({ output: response.parsed_output, ...usageOf(response) }).end();
      return response.parsed_output;
    } catch (err) {
      generation
        .update({ level: "ERROR", statusMessage: err instanceof Error ? err.message : String(err) })
        .end();
      throw err;
    } finally {
      req.onCall?.({ model, usage: used });
    }
  }
}

const countOf = (u: Anthropic.Usage): ModelUsage => ({
  input_tokens: u.input_tokens,
  output_tokens: u.output_tokens,
  cache_read_tokens: u.cache_read_input_tokens ?? 0,
  cache_write_tokens: u.cache_creation_input_tokens ?? 0,
  web_searches: u.server_tool_use?.web_search_requests ?? 0,
});

// Cache reads are ~10% the price of fresh input tokens, so reporting them
// separately is the difference between a real cost figure and a wrong one.
function usageOf(message: { usage: Anthropic.Usage }) {
  const u = message.usage;
  return {
    usageDetails: {
      input: u.input_tokens,
      output: u.output_tokens,
      total: u.input_tokens + u.output_tokens,
      ...(u.cache_read_input_tokens ? { cache_read_input_tokens: u.cache_read_input_tokens } : {}),
      ...(u.cache_creation_input_tokens
        ? { cache_creation_input_tokens: u.cache_creation_input_tokens }
        : {}),
    },
  };
}

function promptLink(prompt: ResolvedPrompt | undefined) {
  if (!prompt) return {};
  return {
    prompt: {
      name: prompt.name,
      // Langfuse's link expects a version number; the committed fallback has
      // none, and `isFallback` is how the trail says so.
      version: prompt.version ?? 0,
      isFallback: prompt.isFallback,
    },
  };
}

// Build the real client, or null when no key is configured so the caller can
// decide what to do. Agent runs genuinely require a model — unlike tracing,
// there is no meaningful degraded mode — so this returns null rather than a
// no-op, and the run endpoint refuses with a clear message.
export function llmFromEnv(env: NodeJS.ProcessEnv = process.env): LlmClient | null {
  const key = env.ANTHROPIC_API_KEY;
  if (!key || key.trim().length < 20) return null;

  // An org-level key must name the workspace it is spending against; a
  // workspace-scoped key already carries that and needs no header. Supporting
  // both means either kind of key from the Console just works.
  const workspaceId = env.ANTHROPIC_WORKSPACE_ID?.trim();

  // Two adjacent fields, one a secret and one not, is a paste error waiting to
  // happen — and the API's answer ("header must be a valid workspace ID") names
  // neither field. Catch it here, where we can, and never send a credential as
  // a header value.
  if (workspaceId && /^sk-ant-/.test(workspaceId)) {
    throw new Error(
      "ANTHROPIC_WORKSPACE_ID contains an API key, not a workspace id. That key " +
        "has been placed in a field meant for a non-secret value — rotate it. A " +
        "workspace-scoped key needs no workspace id: put the key in " +
        "ANTHROPIC_API_KEY and leave ANTHROPIC_WORKSPACE_ID empty.",
    );
  }
  return new AnthropicLlmClient(
    new Anthropic({
      apiKey: key,
      ...(workspaceId ? { defaultHeaders: { "anthropic-workspace-id": workspaceId } } : {}),
    }),
  );
}
