import { z } from "zod";
import {
  Actor,
  Criterion,
  Decision,
  GuardianRule,
  Intent,
  Money,
  ProductRef,
  ProposedAction,
  Rail,
  Region,
  RuleVerdict,
} from "./primitives";

// Every event carries the same envelope: which run it belongs to, its ordinal
// position in that run's stream, when it happened, and who acted. `type` is the
// discriminator; `payload` is validated per-type below.
const envelope = {
  run_id: z.string(),
  seq: z.number().int().nonnegative(),
  ts: z.string().datetime(),
  actor: Actor,
};

// Build one event schema: envelope + literal type tag + typed payload. The two
// renderers consume exactly these shapes — nothing is rendered that isn't here.
function defineEvent<T extends string, P extends z.ZodRawShape>(
  type: T,
  actor: z.infer<typeof Actor>,
  payload: P,
) {
  return z.object({
    ...envelope,
    actor: z.literal(actor),
    type: z.literal(type),
    payload: z.object(payload),
  });
}

// ── Run lifecycle ──────────────────────────────────────────────────────────

// `region` and `currency` are on the run's first event, not derived later from
// the intent's budget: a brief need not name a budget, and a run whose
// settlement currency is unrecoverable from its own trail is not auditable.
const RunCreated = defineEvent("run.created", "system", {
  brief_text: z.string(),
  region: Region,
  currency: z.string().length(3),
});

const BriefParsed = defineEvent("brief.parsed", "system", {
  intent: Intent,
});

// ── Scout: discovery ─────────────────────────────────────────────────────────

const ScoutSourceQueried = defineEvent("scout.source_queried", "scout", {
  source_id: z.string(),
  // "websearch" is open-web discovery: the agent found this page itself rather
  // than it being declared in sources.yaml. A reviewer needs that distinction —
  // a product from a store we chose carries different trust from one the agent
  // turned up mid-run.
  source_type: z.enum(["jsonld", "shopify", "static-file", "websearch"]),
  query: z.string().nullable(),
  result_count: z.number().int().nonnegative(),
});

const ScoutCandidateAdded = defineEvent("scout.candidate_added", "scout", {
  candidate: ProductRef,
});

// ── Analyst: comparison + decision (a product surface — deep by design) ──────

const AnalystShortlisted = defineEvent("analyst.shortlisted", "analyst", {
  criteria: z.array(Criterion),
  shortlisted: z.array(
    z.object({
      product_id: z.string(),
      title: z.string(),
      score: z.number(),
    }),
  ),
});

// One candidate the Analyst turned down, and why. Shared by both outcomes of
// the Analyst step: a decision rejects the alternatives, a decline rejects all.
const RejectedCandidate = z.object({
  product_id: z.string(),
  title: z.string(),
  price: Money,
  score: z.number().nullable(),
  reason: z.string(),
});

// analyst.decided is load-bearing: the rationale text renders verbatim in the
// demo, and alternatives_rejected is what makes the decision auditable. The
// field is always present (may be empty only when there was a single candidate).
const AnalystDecided = defineEvent("analyst.decided", "analyst", {
  chosen: z.object({
    product_id: z.string(),
    title: z.string(),
    price: Money,
    merchant: z.string(),
    url: z.string().url().nullable(),
    score: z.number(),
  }),
  rationale: z.string(),
  criteria: z.array(Criterion),
  alternatives_rejected: z.array(RejectedCandidate),
});

// The other outcome of the Analyst step: none of the candidates is worth
// buying. A separate event rather than a nullable `chosen` on analyst.decided,
// so every consumer of a decision can rely on there being a product in it.
// `candidates_rejected` covers every candidate — a decline with an unexplained
// candidate is as unauditable as a decision with an unexplained alternative.
const AnalystDeclined = defineEvent("analyst.declined", "analyst", {
  reason: z.string(),
  criteria: z.array(Criterion),
  candidates_rejected: z.array(RejectedCandidate),
});

// ── Guardian: the gateway verdict (the OSS differentiator) ───────────────────

// Every one of the seven rules appears in `rules`, each with its own verdict and
// version, and `verdict` is the combined outcome. This is the audit record the
// console table and the dollhouse door animation both read from.
const GuardianEvaluated = defineEvent("guardian.evaluated", "guardian", {
  action: ProposedAction,
  policy_version: z.string(),
  rules: z.array(
    z.object({
      rule: GuardianRule,
      version: z.string(),
      verdict: RuleVerdict,
      detail: z.string(),
    }),
  ),
  verdict: Decision,
});

// ── Concierge / human: approvals ─────────────────────────────────────────────

const ApprovalRequested = defineEvent("approval.requested", "concierge", {
  approval_id: z.string(),
  reason: z.string(),
  action: ProposedAction,
  triggered_by: GuardianRule,
  channel: z.enum(["dashboard", "voice"]),
  expires_at: z.string().datetime().nullable(),
});

const ApprovalGranted = defineEvent("approval.granted", "human", {
  approval_id: z.string(),
  approver: z.string(),
  channel: z.enum(["dashboard", "voice"]),
  note: z.string().nullable(),
});

const ApprovalDenied = defineEvent("approval.denied", "human", {
  approval_id: z.string(),
  approver: z.string(),
  channel: z.enum(["dashboard", "voice"]),
  reason: z.string(),
});

// ── Treasurer: checkout execution ────────────────────────────────────────────

const TreasurerCheckoutCreated = defineEvent("treasurer.checkout_created", "treasurer", {
  checkout_session_id: z.string(),
  product_id: z.string(),
  merchant: z.string(),
  amount: Money,
  rail: Rail,
});

const TreasurerPaymentAuthorized = defineEvent("treasurer.payment_authorized", "treasurer", {
  checkout_session_id: z.string(),
  payment_id: z.string(),
  amount: Money,
  rail: Rail,
});

// ── Run terminals ────────────────────────────────────────────────────────────

const RunCompleted = defineEvent("run.completed", "system", {
  outcome: z.literal("purchased"),
  product_id: z.string(),
  amount: Money,
});

const RunBlocked = defineEvent("run.blocked", "system", {
  reason: z.string(),
  // no_suitable_candidate: the run worked but there was nothing worth buying —
  // either Scout found no candidates or the Analyst declined all of them.
  blocked_by: z.enum([
    "guardian",
    "approval_denied",
    "approval_timeout",
    "no_suitable_candidate",
    "error",
  ]),
  rule: GuardianRule.nullable(),
});

// The registry: single source of truth for the event stream. `validateEvent`
// (index.ts) dispatches on `type` through this map; the discriminated union
// below gives callers a fully-typed `Event`.
export const eventSchemas = {
  "run.created": RunCreated,
  "brief.parsed": BriefParsed,
  "scout.source_queried": ScoutSourceQueried,
  "scout.candidate_added": ScoutCandidateAdded,
  "analyst.shortlisted": AnalystShortlisted,
  "analyst.decided": AnalystDecided,
  "analyst.declined": AnalystDeclined,
  "guardian.evaluated": GuardianEvaluated,
  "approval.requested": ApprovalRequested,
  "approval.granted": ApprovalGranted,
  "approval.denied": ApprovalDenied,
  "treasurer.checkout_created": TreasurerCheckoutCreated,
  "treasurer.payment_authorized": TreasurerPaymentAuthorized,
  "run.completed": RunCompleted,
  "run.blocked": RunBlocked,
} as const;

export type EventTypeName = keyof typeof eventSchemas;

export const Event = z.discriminatedUnion("type", [
  RunCreated,
  BriefParsed,
  ScoutSourceQueried,
  ScoutCandidateAdded,
  AnalystShortlisted,
  AnalystDecided,
  AnalystDeclined,
  GuardianEvaluated,
  ApprovalRequested,
  ApprovalGranted,
  ApprovalDenied,
  TreasurerCheckoutCreated,
  TreasurerPaymentAuthorized,
  RunCompleted,
  RunBlocked,
]);
export type Event = z.infer<typeof Event>;
