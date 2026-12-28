import type { Event, Intent, Money, Quote } from "@openhouse/schema";
import type { z } from "zod/v4";
import type { Db } from "../db.js";
import type { StoreCheck } from "./store-check.js";

// ── Tools ───────────────────────────────────────────────────────────────────
//
// A tool is a named, schema-validated function an agent may call. The shape is
// deliberately small: name, description and schema are what the model sees;
// `handler` is what actually runs.
export interface Tool<I = unknown, O = unknown> {
  name: string;
  description: string;
  inputSchema: z.ZodType<I>;
  handler: (input: I, ctx: AgentContext) => Promise<O>;
}

// Middleware takes a tool and returns a tool of the *same shape*, which is what
// lets it wrap without anything downstream noticing.
//
// This is the seam the Guardian occupies in W4:
//
//   const tools = [createCheckout, completeCheckout].map(withGuardian(policy));
//
// The Treasurer never learns the Guardian exists — and an agent that cannot see
// the gateway cannot be talked out of calling it, which is the whole
// defence-in-depth claim. Keep it that way: no `if (guardian)` in agent code.
export type ToolMiddleware = <I, O>(tool: Tool<I, O>) => Tool<I, O>;

// Apply middleware in order. W3 passes an empty list; W4 passes [withGuardian].
export function applyMiddleware(tools: Tool[], middleware: ToolMiddleware[]): Tool[] {
  return tools.map((tool) => middleware.reduce((wrapped, mw) => mw(wrapped), tool));
}

// ── Run state ───────────────────────────────────────────────────────────────
//
// Shared, mutable state threaded through the pipeline. Each role reads what the
// previous one wrote. Kept as one plain object rather than passed-through
// arguments so the pipeline reads top-to-bottom (CLAUDE.md rule 8).
export interface RunState {
  runId: string;
  brief: string;
  intent: Intent | null;
  /** The only prices this run knows. Agents refer to them by `quote_id`. */
  candidates: Quote[];
  chosen: Quote | null;
  /** Set when the Analyst declined every candidate: why nothing was bought. */
  declineReason: string | null;
  /** The session the Treasurer opened, and what is in it. */
  checkout: (Purchase & { sessionId: string }) | null;
  /** What the shop's own page said about the chosen quote. */
  storeCheck: StoreCheck | null;
  /** Set only once payment succeeded or the link was handed over. What run.completed reports. */
  ending: (Purchase & { outcome: "purchased" | "handed_off" }) | null;
}

export interface Purchase {
  quoteId: string;
  quantity: number;
  amount: Money;
}

// What a role function is handed. `emit` is the only way an agent records
// anything: it validates against the schema, persists, and streams — one path,
// so an event can never reach a renderer without also reaching the audit log.
export interface AgentContext {
  db: Db;
  state: RunState;
  emit: (event: Omit<Event, "run_id" | "seq" | "ts">) => Promise<void>;
}

// Every role has the same signature. The orchestrator just calls them in order.
export type AgentRole = (ctx: AgentContext) => Promise<void>;
