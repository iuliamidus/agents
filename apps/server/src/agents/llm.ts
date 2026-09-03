// The model seam. Same pattern as PaymentHandler and Fetcher: agents depend on
// an interface, tests inject a scripted implementation, and no test needs an API
// key, a network, or a budget.
//
// Docs read before writing this (CLAUDE.md rule 4): the Anthropic TypeScript
// SDK reference bundled with the claude-api skill.

import Anthropic from "@anthropic-ai/sdk";
import { startObservation } from "@langfuse/tracing";
import type { ResolvedPrompt } from "../prompts/index.js";

// Per-role models. The Analyst reasons and its rationale is rendered verbatim in
// the demo, so it gets the strongest model; Scout and Treasurer mostly shuffle
// structured data between tools. Env-overridable so a run can be re-priced
// without a code change.
export const MODELS = {
  analyst: process.env.OPENHOUSE_MODEL_ANALYST ?? "claude-opus-5",
  treasurer: process.env.OPENHOUSE_MODEL_TREASURER ?? "claude-haiku-4-5",
  // Intent parsing is a system step, not an agent, but a misparsed budget or
  // deadline silently poisons every downstream decision — so it is worth the
  // strong model despite being one short call.
  intent: process.env.OPENHOUSE_MODEL_INTENT ?? "claude-opus-5",
} as const;

export type Role = keyof typeof MODELS;

// Claude 5-family models take adaptive thinking and `output_config.effort`.
// Haiku 4.5 predates both: it rejects `effort` outright and uses the older
// fixed-budget thinking form. One branch, kept explicit rather than hidden in a
// config map, because getting it wrong is a 400 at runtime.
function isClaude5Family(model: string): boolean {
  return /^claude-(opus-5|sonnet-5|fable-5|opus-4-[678]|sonnet-4-6)/.test(model);
}

export interface LlmRequest {
  role: Role;
  system: string;
  messages: Anthropic.MessageParam[];
  tools?: Anthropic.Tool[];
  maxTokens?: number;
  /**
   * Which prompt produced this call. Recorded on the generation so a decision's
   * trail says which instructions were in force — "why did it decide that?" is
   * unanswerable otherwise.
   */
  prompt?: ResolvedPrompt;
}

export interface LlmClient {
  complete(req: LlmRequest): Promise<Anthropic.Message>;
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
      {
        model,
        input: req.messages,
        ...(req.prompt
          ? {
              prompt: {
                name: req.prompt.name,
                // Langfuse's link expects a version number; the committed
                // fallback has none, and `isFallback` is how the trail says so.
                version: req.prompt.version ?? 0,
                isFallback: req.prompt.isFallback,
              },
            }
          : {}),
      },
      { asType: "generation" },
    );

    try {
      const message = await this.client.messages.create({
        model,
        max_tokens: req.maxTokens ?? 16000,
        system: req.system,
        messages: req.messages,
        ...(req.tools ? { tools: req.tools } : {}),
        ...(isClaude5Family(model)
          ? { thinking: { type: "adaptive" as const }, output_config: { effort: "high" as const } }
          : {}),
      });

      // Cache reads are ~10% the price of fresh input tokens, so reporting them
      // separately is the difference between a real cost figure and a wrong one.
      const usage = message.usage;
      generation
        .update({
          output: message.content,
          usageDetails: {
            input: usage.input_tokens,
            output: usage.output_tokens,
            total: usage.input_tokens + usage.output_tokens,
            ...(usage.cache_read_input_tokens
              ? { cache_read_input_tokens: usage.cache_read_input_tokens }
              : {}),
            ...(usage.cache_creation_input_tokens
              ? { cache_creation_input_tokens: usage.cache_creation_input_tokens }
              : {}),
          },
        })
        .end();

      return message;
    } catch (err) {
      generation
        .update({ level: "ERROR", statusMessage: err instanceof Error ? err.message : String(err) })
        .end();
      throw err;
    }
  }
}

// Build the real client, or null when no key is configured so the caller can
// decide what to do. Agent runs genuinely require a model — unlike tracing,
// there is no meaningful degraded mode — so this returns null rather than a
// no-op, and the run endpoint refuses with a clear message.
export function llmFromEnv(env: NodeJS.ProcessEnv = process.env): LlmClient | null {
  const key = env.ANTHROPIC_API_KEY;
  if (!key || key.trim().length < 20) return null;
  return new AnthropicLlmClient(new Anthropic({ apiKey: key }));
}
