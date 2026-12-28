import type {
  Approval,
  AuditRecord,
  Event,
  FreshPrice,
  GuardianRule,
  Money,
  Policy,
  Quote,
  Rail,
  RejectedCandidate,
  RunMode,
  StoreCheckResult,
} from "@openhouse/schema";
import type { AuditStore } from "./store.js";

type Draft<T> = T extends Event ? Pick<T, "actor" | "type" | "payload"> : never;
/** The three events a Guardian writes, without the envelope the log adds. */
export type GuardianEvent = Draft<
  Extract<Event, { type: "guardian.requoted" | "guardian.evaluated" | "guardian.refused" }>
>;

export interface GuardianDeps {
  policy: Policy;
  /** Looks up the same item's price now. May throw, or never answer. */
  requote: (quote: Quote) => Promise<FreshPrice>;
  store: AuditStore;
  emit: (event: GuardianEvent) => Promise<void>;
  now?: () => Date;
  /** How long `requote` gets before it counts as no answer. */
  requote_timeout_ms?: number;
}

export interface CheckoutRequest {
  run_id: string;
  mode: RunMode;
  rail: Rail | null;
  /** The only part a model supplies. Everything else comes from our own records. */
  requested: { quote_id: string; quantity: number };
  brief: { text: string; budget: Money | null };
  chosen: Quote;
  rationale: string;
  alternatives_rejected: RejectedCandidate[];
  store_check: StoreCheckResult;
  approval: Approval | null;
}

export type Answer =
  | { decision: "allow"; evaluation_id: string; amount: Money; expires_at: string }
  | {
      decision: "needs_approval";
      evaluation_id: string;
      amount: Money;
      rule: GuardianRule;
      reason: string;
    }
  | { decision: "deny"; rule: GuardianRule | null; reason: string };

export type Outcome = Extract<AuditRecord, { kind: "settlement" }>["outcome"];
export type Used = { ok: true } | { ok: false; reason: string };

export interface Guardian {
  /** Never throws. If something breaks, the answer is `deny`. */
  evaluate(request: CheckoutRequest): Promise<Answer>;
  /** Use up an `allow`, just before acting on it. Works once, for exactly what was allowed. */
  redeem(evaluationId: string, action: { quote_id: string; quantity: number; amount: Money }): Used;
  /** Say how it ended. A payment that failed gives its money back to the budget. */
  settle(evaluationId: string, outcome: Outcome): Used;
}

/** How long an unused `allow` lasts. */
export const ALLOW_TTL_MS = 2 * 60_000;

export function createGuardian(_deps: GuardianDeps): Guardian {
  throw new Error("not implemented");
}
