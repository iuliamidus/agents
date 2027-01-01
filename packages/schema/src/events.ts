import { z } from "zod";
import {
  Actor,
  Criterion,
  Decision,
  GuardianRule,
  Intent,
  Money,
  ProposedAction,
  Rail,
  Region,
  RuleResult,
  Shopper,
} from "./primitives";
import {
  Availability,
  Exercise,
  FreshPrice,
  HttpsUrl,
  Quote,
  QuoteSource,
  RunMode,
  StoreCheckResult,
} from "./quotes";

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
  mode: RunMode,
  // Kept because it changes what gets chosen: without it, nobody could tell later
  // why a size was insisted on. Null when none was given, and before 2026-12-30.
  shopper: Shopper.nullable().default(null),
  // Null for a real request. A staged one says so on its first line, so nobody can
  // mistake it for real shopping later.
  exercise: Exercise.nullable().default(null),
});

const BriefParsed = defineEvent("brief.parsed", "system", {
  intent: Intent,
});

// ── Scout: discovery ─────────────────────────────────────────────────────────

const ScoutSourceQueried = defineEvent("scout.source_queried", "scout", {
  source_id: z.string(),
  source_type: QuoteSource,
  query: z.string().nullable(),
  result_count: z.number().int().nonnegative(),
  // Why this source gave nothing, or null if it answered. Without it, "the store
  // had no jumpers" and "the store was down" read the same in the trail.
  error: z.string().nullable(),
});

const ScoutCandidateAdded = defineEvent("scout.candidate_added", "scout", {
  // The whole quote, not a reference: this event is the only record of the price.
  quote: Quote,
});

// ── Analyst: comparison + decision (a product surface — deep by design) ──────

const AnalystShortlisted = defineEvent("analyst.shortlisted", "analyst", {
  criteria: z.array(Criterion),
  shortlisted: z.array(
    z.object({
      quote_id: z.string(),
      title: z.string(),
      // Null when the Analyst never scored it. A zero would be a judgment.
      score: z.number().nullable(),
    }),
  ),
});

// One candidate the Analyst turned down, and why. Shared by both outcomes of
// the Analyst step: a decision rejects the alternatives, a decline rejects all.
export const RejectedCandidate = z.object({
  quote_id: z.string(),
  title: z.string(),
  price: Money,
  score: z.number().nullable(),
  reason: z.string(),
});

export type RejectedCandidate = z.infer<typeof RejectedCandidate>;

// analyst.decided is load-bearing: the rationale text renders verbatim in the
// demo, and alternatives_rejected is what makes the decision auditable. The
// field is always present (may be empty only when there was a single candidate).
const AnalystDecided = defineEvent("analyst.decided", "analyst", {
  chosen: z.object({
    quote_id: z.string(),
    title: z.string(),
    price: Money,
    merchant: z.string(),
    url: z.string().url().nullable(),
    score: z.number(),
  }),
  rationale: z.string(),
  // What the shopper should know before paying, such as "it is pre-owned". On its own
  // so it can be shown beside the button, not buried in the reasoning. Null when there
  // is nothing, and on runs before 2027-01-01, where the rationale may hold one.
  caveat: z.string().min(1).nullable().default(null),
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

// The price fetched again at decision time, beside what Scout was quoted. Its own
// event because it is evidence, whereas guardian.evaluated is a judgment on it.
// An unreachable source is recorded, not skipped: it is why the guard failed.
const GuardianRequoted = defineEvent("guardian.requoted", "guardian", {
  quote_id: z.string(),
  original: z.object({
    price: Money,
    availability: Availability,
    fetched_at: z.string().datetime(),
  }),
  fresh: FreshPrice,
});

// Every one of the seven rules appears in `rules`, each with its own verdict and
// version, and `verdict` is the combined outcome. This is the audit record the
// console table and the dollhouse door animation both read from.
const GuardianEvaluated = defineEvent("guardian.evaluated", "guardian", {
  action: ProposedAction,
  policy_version: z.string(),
  rules: z.array(RuleResult),
  verdict: Decision,
  // Set when a person's approval is why a `needs_approval` rule became an `allow`.
  approval_id: z.string().nullable(),
});

// Turned away before the rules: the request wasn't for the item that was decided
// on, or not for a possible quantity. There is no agreed purchase to run seven
// rules against, and padding out a `guardian.evaluated` would be a false record.
const GuardianRefused = defineEvent("guardian.refused", "guardian", {
  requested_quote_id: z.string(),
  requested_quantity: z.number(),
  reason: z.string(),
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

// The chosen quote against what the shop itself says, before anyone pays. A catalogue
// can hand us a converted price without saying so, and the shop will charge its
// own. `unknown` means we could not tell, which is not the same as a match.
const TreasurerStoreChecked = defineEvent("treasurer.store_checked", "treasurer", {
  quote_id: z.string(),
  url: HttpsUrl.nullable(),
  quoted: Money,
  store_price: Money.nullable(),
  result: StoreCheckResult,
  detail: z.string(),
  // The shop's own name for this exact size or colour, which a catalogue can leave
  // out. Null when it didn't say, and on runs from before 2026-12-30.
  variant: z.string().nullable().default(null),
});

const TreasurerCheckoutCreated = defineEvent("treasurer.checkout_created", "treasurer", {
  checkout_session_id: z.string(),
  quote_id: z.string(),
  quantity: z.number().int().positive(),
  merchant: z.string(),
  amount: Money,
  rail: Rail,
});

const TreasurerPaymentAuthorized = defineEvent("treasurer.payment_authorized", "treasurer", {
  checkout_session_id: z.string(),
  // Two different things. `payment_id` is the processor's own reference, which is
  // what reconciles this trail with Stripe; `order_id` is the merchant's.
  payment_id: z.string(),
  order_id: z.string(),
  amount: Money,
  rail: Rail,
});

// The end of a `human` run: a link, not a purchase. `amount` is the item total we
// approved. The store adds shipping and tax, and we never learn if it was paid.
const TreasurerCheckoutHandedOff = defineEvent("treasurer.checkout_handed_off", "treasurer", {
  quote_id: z.string(),
  quantity: z.number().int().positive(),
  merchant: z.string(),
  amount: Money,
  url: HttpsUrl,
  // A web find has no checkout link, so the human lands on the product page.
  url_kind: z.enum(["checkout", "product_page"]),
});

// ── What the thinking cost ───────────────────────────────────────────────────

// One per request to a model, by whoever made it. `system` is the step that reads the
// brief. Written by our code from the API's own count; an agent never reports its cost.
const ModelCalled = z.object({
  ...envelope,
  actor: z.enum(["system", "scout", "analyst", "treasurer"]),
  type: z.literal("model.called"),
  payload: z.object({
    model: z.string(),
    // Null when the call failed before saying. It may still have been charged for.
    usage: z
      .object({
        input_tokens: z.number().int().nonnegative(),
        output_tokens: z.number().int().nonnegative(),
        cache_read_tokens: z.number().int().nonnegative(),
        cache_write_tokens: z.number().int().nonnegative(),
        web_searches: z.number().int().nonnegative(),
      })
      .nullable(),
    // Millionths of a US dollar, because a cent is too coarse for one call. Worked out
    // from list prices as they were on `prices_as_of`. Null when it isn't known, which
    // is not the same as free.
    cost_micro_usd: z.number().int().nonnegative().nullable(),
    prices_as_of: z.string().date(),
  }),
});

// ── Run terminals ────────────────────────────────────────────────────────────

// What actually happened, taken from the ending rather than from the Analyst's
// decision: if the two ever differ, this must say what was bought.
const RunCompleted = defineEvent("run.completed", "system", {
  outcome: z.enum(["purchased", "handed_off"]),
  quote_id: z.string(),
  quantity: z.number().int().positive(),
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
    // No longer written: the Guardian decides this now (`stale_quote_guard`). Kept
    // because runs saved before 2026-12-29 use it, and they must stay readable.
    "store_price_mismatch",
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
  "guardian.requoted": GuardianRequoted,
  "guardian.evaluated": GuardianEvaluated,
  "guardian.refused": GuardianRefused,
  "approval.requested": ApprovalRequested,
  "approval.granted": ApprovalGranted,
  "approval.denied": ApprovalDenied,
  "treasurer.store_checked": TreasurerStoreChecked,
  "treasurer.checkout_created": TreasurerCheckoutCreated,
  "treasurer.payment_authorized": TreasurerPaymentAuthorized,
  "treasurer.checkout_handed_off": TreasurerCheckoutHandedOff,
  "model.called": ModelCalled,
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
  GuardianRequoted,
  GuardianEvaluated,
  GuardianRefused,
  ApprovalRequested,
  ApprovalGranted,
  ApprovalDenied,
  TreasurerStoreChecked,
  TreasurerCheckoutCreated,
  TreasurerPaymentAuthorized,
  TreasurerCheckoutHandedOff,
  ModelCalled,
  RunCompleted,
  RunBlocked,
]);
export type Event = z.infer<typeof Event>;
