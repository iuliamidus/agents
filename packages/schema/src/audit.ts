import { z } from "zod";
import { RejectedCandidate } from "./events";
import { Decision, Money, ProposedAction, Rail, RuleResult } from "./primitives";
import { FreshPrice, Quote, RunMode, StoreCheckResult } from "./quotes";

// A person's yes. It covers one quote, up to a quantity and an amount, once.
export const Approval = z.object({
  approval_id: z.string().min(1),
  approver: z.string().min(1),
  channel: z.enum(["dashboard", "voice"]),
  quote_id: z.string(),
  quantity: z.number().int().positive(),
  max_amount: Money,
  granted_at: z.string().datetime(),
  expires_at: z.string().datetime(),
});
export type Approval = z.infer<typeof Approval>;

const base = { record_id: z.string(), run_id: z.string(), ts: z.string().datetime() };

// Everything the Guardian knew when it answered, in one place: a reviewer should
// not have to rebuild it from the event stream.
const Evaluation = z.object({
  ...base,
  kind: z.literal("evaluation"),
  mode: RunMode,
  brief: z.object({ text: z.string(), budget: Money.nullable() }),
  chosen: Quote,
  rationale: z.string(),
  alternatives_rejected: z.array(RejectedCandidate),
  store_check: StoreCheckResult,
  fresh: FreshPrice,
  action: ProposedAction,
  policy_version: z.string(),
  rules: z.array(RuleResult),
  decision: Decision,
  approval: Approval.nullable(),
  // When an `allow` lapses if it isn't used. Null for any other decision.
  expires_at: z.string().datetime().nullable(),
});

const Refusal = z.object({
  ...base,
  kind: z.literal("refusal"),
  requested_quote_id: z.string(),
  requested_quantity: z.number(),
  reason: z.string(),
});

// Records are never edited, so what happens to an `allow` afterwards is a new
// record pointing back at it: it was used, and then how that ended.
const Redemption = z.object({
  ...base,
  kind: z.literal("redemption"),
  evaluation_id: z.string(),
});

const Settlement = z.object({
  ...base,
  kind: z.literal("settlement"),
  evaluation_id: z.string(),
  outcome: z.discriminatedUnion("status", [
    z.object({ status: z.literal("paid"), rail: Rail, payment_id: z.string() }),
    z.object({ status: z.literal("handed_off") }),
    // Nothing was spent, so the money counts as available again.
    z.object({ status: z.literal("released"), reason: z.string() }),
  ]),
});

export const AuditRecord = z.discriminatedUnion("kind", [
  Evaluation,
  Refusal,
  Redemption,
  Settlement,
]);
export type AuditRecord = z.infer<typeof AuditRecord>;
