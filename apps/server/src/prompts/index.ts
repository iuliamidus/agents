// Prompt management. Docs read before writing this (CLAUDE.md rule 4):
//   https://langfuse.com/docs/prompt-management/get-started
//   https://langfuse.com/docs/prompt-management/features/guaranteed-availability
//
// ── Why this does not make Langfuse load-bearing ────────────────────────────
//
// Fetching prompts at runtime would normally put a SaaS in the critical path of
// every agent run: Langfuse down means no prompt means no purchase. That would
// contradict the property established when tracing went in — losing Langfuse
// costs debugging convenience, never function.
//
// Every fetch therefore passes the committed prompt from definitions.ts as its
// `fallback`. Langfuse is where a prompt is *edited and versioned*; the repo is
// where it is *guaranteed*. No keys, no network, or an unknown prompt name all
// resolve to the committed text, and the run proceeds unchanged.
//
// ── Why the version is recorded on the trace ────────────────────────────────
//
// analyst.decided's rationale is a product surface and part of the audit record.
// Which prompt produced it is therefore part of the evidence: "why did it decide
// that?" is unanswerable if you cannot tell which instructions were in force.
// Every resolved prompt carries name + version + isFallback, and llm.ts attaches
// those to the generation, so drift between the repo and Langfuse is visible in
// the trail rather than silent.

import { LangfuseClient } from "@langfuse/client";
import { PROMPTS, type PromptKey } from "./definitions.js";

export interface ResolvedPrompt {
  name: string;
  /** Langfuse version number, or null when the committed fallback was used. */
  version: number | null;
  /** True when Langfuse was unavailable or had no such prompt. */
  isFallback: boolean;
  /** Template with {{variables}} substituted. */
  text: string;
}

const enabled = Boolean(process.env.LANGFUSE_PUBLIC_KEY && process.env.LANGFUSE_SECRET_KEY);
let client: LangfuseClient | undefined;

function getClient(): LangfuseClient | undefined {
  if (!enabled) return undefined;
  client ??= new LangfuseClient();
  return client;
}

// Substitute {{name}} placeholders. Used for the fallback path; the Langfuse
// path uses the SDK's own compile() so behaviour matches what the UI previews.
export function compileLocal(template: string, variables: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (whole: string, key: string) => {
    const value = variables[key];
    // An unsupplied variable is left as-is rather than blanked: a visible
    // {{region}} in a trace is a bug you notice, an empty string is one you
    // don't.
    return value ?? whole;
  });
}

// Resolve a prompt: Langfuse's production label if reachable, the committed text
// otherwise. Never throws — a prompt is always returned.
export async function getPrompt(
  key: PromptKey,
  variables: Record<string, string> = {},
): Promise<ResolvedPrompt> {
  const def = PROMPTS[key];
  const lf = getClient();

  if (lf) {
    try {
      const prompt = await lf.prompt.get(def.name, { type: "text", fallback: def.prompt });
      return {
        name: def.name,
        // The SDK sets isFallback when it served our committed text; there is no
        // meaningful version number in that case, and reporting one would be a
        // lie in the audit trail.
        version: prompt.isFallback ? null : (prompt.version ?? null),
        isFallback: Boolean(prompt.isFallback),
        text: prompt.compile(variables),
      };
    } catch (err) {
      // The SDK's fallback covers the documented failure modes; this catch is
      // for the undocumented ones. A prompt-management outage must not surface
      // as a failed purchase.
      console.warn(
        `langfuse: prompt "${def.name}" unavailable, using committed version: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  return {
    name: def.name,
    version: null,
    isFallback: true,
    text: compileLocal(def.prompt, variables),
  };
}

// Warm the cache so the first real run does not pay the fetch latency, and so a
// misconfigured project is discovered at boot rather than mid-purchase. Reports
// what it found; never fatal, because the committed prompts still work.
export async function prefetchPrompts(): Promise<void> {
  if (!getClient()) return;
  const results = await Promise.all(
    (Object.keys(PROMPTS) as PromptKey[]).map(async (key) => {
      const p = await getPrompt(key);
      return `${p.name}${p.isFallback ? " (committed)" : ` v${p.version}`}`;
    }),
  );
  console.log(`prompts: ${results.join(", ")}`);
}

export { PROMPTS } from "./definitions.js";
export type { PromptKey } from "./definitions.js";
