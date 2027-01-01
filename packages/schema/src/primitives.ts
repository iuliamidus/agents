import { z } from "zod";

// Shared value objects used across events, products, policies and audit records.
// Everything downstream (agents, guardian, emitter, renderers) imports from here
// so a field only ever has one definition. SCHEMA-FIRST: add here, never inline.

// Every agent, gateway, or system component that can author an event.
export const Actor = z.enum([
  "scout",
  "analyst",
  "guardian",
  "treasurer",
  "concierge",
  "human",
  "system",
]);
export type Actor = z.infer<typeof Actor>;

// Money is stored as an integer count of minor units (pence, cents) plus an
// ISO-4217 currency, never a float — money math on floats is a bug factory.
export const Money = z.object({
  amount_minor: z.number().int(),
  currency: z.string().length(3),
});
export type Money = z.infer<typeof Money>;

// The shopper's region, chosen up front exactly as on a real storefront.
//
// This is how the system avoids currency conversion, and that is a deliberate
// architectural choice rather than a shortcut. Converting would put a
// time-varying third-party FX rate inside the Guardian's verdicts (was £50 the
// cap, at whose rate, at what second?), give the stale-quote guard a second axis
// where sterling moving trips a control meant for merchants repricing, and make
// the audited amount differ from the amount actually settled. Picking a region
// keeps catalog, budget, policy and settlement in one currency end to end.
export const Region = z.enum(["uk", "us"]);
export type Region = z.infer<typeof Region>;

// A region's settlement currency and display label. Both renderers and the
// server read this, so it lives with the schema rather than in app config.
export const REGIONS: Record<Region, { label: string; currency: string }> = {
  uk: { label: "United Kingdom", currency: "GBP" },
  us: { label: "United States", currency: "USD" },
};

export function currencyForRegion(region: Region): string {
  return REGIONS[region].currency;
}

// The rails a payment can settle over. `acp` = Stripe ACP checkout,
// `card` = single-use Stripe Issuing virtual card (W7).
export const Rail = z.enum(["acp", "card"]);
export type Rail = z.infer<typeof Rail>;

// New or used. `null` wherever this appears means nobody said, which is not "new".
export const Condition = z.enum(["new", "secondhand"]);
export type Condition = z.infer<typeof Condition>;

// The structured intent extracted from a free-text brief (emitted in brief.parsed).
export const Intent = z.object({
  item: z.string(),
  constraints: z.array(z.string()),
  budget: Money.nullable(),
  preferences: z.array(z.string()),
  // The only condition worth showing this shopper, or null for either. Code holds the
  // search to it. Runs before 2027-01-01 never asked.
  condition: Condition.nullable().default(null),
});
export type Intent = z.infer<typeof Intent>;

// What a shopper has told us about themselves, to save typing it each time. Optional,
// all of it: plenty of things have no size and aren't for anyone in particular.
export const Shopper = z.object({
  shopping_for: z.enum(["women", "men", "children"]).nullable(),
  size: z.string().trim().min(1).max(60).nullable(),
  // Likes and dislikes in their own words, such as "no polyester".
  notes: z.string().trim().min(1).max(200).nullable(),
  new_only: z.boolean().default(false),
});
export type Shopper = z.infer<typeof Shopper>;

// A single weighted criterion the Analyst scores candidates against.
export const Criterion = z.object({
  name: z.string(),
  weight: z.number(),
});
export type Criterion = z.infer<typeof Criterion>;

// The seven Guardian controls, evaluated on every payment-touching action.
// The first six are the commodity spend controls; stale_quote_guard is the
// differentiator (block if price/availability moved since Scout's quote).
export const GuardianRule = z.enum([
  "per_transaction_cap",
  "session_budget",
  "velocity_limit",
  "merchant_allowlist",
  "category_rules",
  "approval_threshold",
  "stale_quote_guard",
]);
export type GuardianRule = z.infer<typeof GuardianRule>;

// Per-rule verdict. `not_applicable` keeps the record complete: every rule
// appears in every evaluation, even when it had nothing to say. `warn` lets the
// action go ahead but says there is something a person should see.
export const RuleVerdict = z.enum(["pass", "warn", "fail", "needs_approval", "not_applicable"]);
export type RuleVerdict = z.infer<typeof RuleVerdict>;

// One rule's part of an evaluation.
export const RuleResult = z.object({
  rule: GuardianRule,
  version: z.string(),
  verdict: RuleVerdict,
  detail: z.string(),
});
export type RuleResult = z.infer<typeof RuleResult>;

// The combined outcome of an evaluation, after folding all rule verdicts together.
export const Decision = z.enum(["allow", "deny", "needs_approval"]);
export type Decision = z.infer<typeof Decision>;

// The proposed action a Guardian evaluation is about. `quote` is the basis the
// stale-quote guard re-validates against at decision time.
export const ProposedAction = z.object({
  kind: z.literal("checkout"),
  quote_id: z.string(),
  quantity: z.number().int().positive(),
  merchant: z.string(),
  // What would be spent: the price times the quantity.
  amount: Money,
  // Null when a human pays at the store, where we never touch a rail.
  rail: Rail.nullable(),
  quote: z.object({
    quoted_amount: Money,
    quoted_at: z.string().datetime(),
  }),
});
export type ProposedAction = z.infer<typeof ProposedAction>;
