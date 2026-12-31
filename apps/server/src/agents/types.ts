import type {
  Approval,
  Event,
  Exercise,
  Intent,
  Money,
  Quote,
  Rail,
  RejectedCandidate,
  Shopper,
} from "@openhouse/schema";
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

// ── Run state ───────────────────────────────────────────────────────────────
//
// Shared, mutable state threaded through the pipeline. Each role reads what the
// previous one wrote. Kept as one plain object rather than passed-through
// arguments so the pipeline reads top-to-bottom (CLAUDE.md rule 8).
export interface RunState {
  runId: string;
  brief: string;
  /** Preferences the shopper saved earlier, if they sent any with this request. */
  shopper: Shopper | null;
  /** Set on a staged run, where some of what the agents meet is ours. */
  exercise: Exercise | null;
  intent: Intent | null;
  /** The only prices this run knows. Agents refer to them by `quote_id`. */
  candidates: Quote[];
  chosen: Quote | null;
  /** Why the Analyst chose it, and why not the others. The Guardian's record keeps both. */
  reasons: { rationale: string; alternatives_rejected: RejectedCandidate[] } | null;
  /** Set when the Analyst declined every candidate: why nothing was bought. */
  declineReason: string | null;
  /** The session the Treasurer opened, and what is in it. */
  checkout: (Purchase & { sessionId: string }) | null;
  /** What the shop's own page said about the chosen quote. */
  storeCheck: StoreCheck | null;
  /** Set only once payment succeeded or the link was handed over. What run.completed reports. */
  ending:
    | (Purchase &
        ({ outcome: "purchased"; paymentId: string; rail: Rail } | { outcome: "handed_off" }))
    | null;
  /**
   * What the Guardian allowed and hasn't been used yet. Payment tools take their
   * amount from here and nowhere else. Only `guard.ts` sets it.
   */
  permit: { evaluation_id: string; quote_id: string; quantity: number; amount: Money } | null;
  /** Set when the run must end without buying. */
  stopped: Extract<Event, { type: "run.blocked" }>["payload"] | null;
  /** Set when a person has been asked and the run must wait for them. */
  waiting: boolean;
  /** The yes a person gave, on a run that is carrying on after one. */
  approval: Approval | null;
}

export const newState = (
  runId: string,
  brief: string,
  shopper: Shopper | null = null,
  exercise: Exercise | null = null,
): RunState => ({
  runId,
  brief,
  shopper,
  exercise,
  intent: null,
  candidates: [],
  chosen: null,
  reasons: null,
  declineReason: null,
  checkout: null,
  storeCheck: null,
  ending: null,
  permit: null,
  stopped: null,
  waiting: false,
  approval: null,
});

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
