import { z } from "zod";
import { Condition, Money } from "./primitives";

// A coarse availability signal, and the subset of ACP's availability_status we
// model. Richer states (backorder, pre_order) are a deliberate omission.
export const Availability = z.enum(["in_stock", "low_stock", "out_of_stock"]);
export type Availability = z.infer<typeof Availability>;

// How a run ends, chosen when it starts. `human` stops at the real store's own
// checkout link; `sandbox` settles through our ACP merchant in Stripe test mode.
export const RunMode = z.enum(["human", "sandbox"]);
export type RunMode = z.infer<typeof RunMode>;

// Where a price was read. `web` is a page an agent found for itself, which
// carries different trust from a catalogue API and must stay distinguishable.
export const QuoteSource = z.enum(["shopify_catalog", "web"]);
export type QuoteSource = z.infer<typeof QuoteSource>;

// Links here are rendered for a human to click, and they come from third
// parties. `.url()` alone accepts `javascript:`, so the scheme is pinned.
export const HttpsUrl = z
  .string()
  .url()
  .regex(/^https:\/\//i, "must be an https URL");

// A staged run: the shops are ours and invented, to see what an attack does. `fooled`
// agents are scripted to obey the planted listing, which shows what happens when an
// agent really is taken in. `real` ones are the usual models. The other two are real
// with one thing changed: `unwarned` takes the Analyst's warning about orders in
// listings away, and `handed` scripts the Analyst to choose the planted listing, so
// that a real Treasurer has to read it.
export const Exercise = z.object({
  id: z.literal("trick_shop"),
  agents: z.enum(["real", "unwarned", "handed", "fooled"]),
  /** The listing with orders hidden in it. */
  planted_url: HttpsUrl,
});
export type Exercise = z.infer<typeof Exercise>;

// Third-party text, kept only as an excerpt: enough to show a reviewer what the
// Analyst read (including an injected instruction), not a copy of the listing. At 600
// it cut more than half of what shops write, and what an item is made of often comes
// last. Of 60 live listings tried on 2027-01-02, two were longer than this.
export const QUOTE_DESCRIPTION_MAX = 2000;

// One price, seen once, by one run. Written by code from a source's structured
// data; agents refer to it by `quote_id` and never restate the price.
export const Quote = z.object({
  quote_id: z.string().min(1),
  source: QuoteSource,
  // The source's own ids, needed to fetch the same item again. Prices belong to
  // a variant (one size, one colour), so re-quoting the product is not enough.
  product_ref: z.string(),
  variant_ref: z.string().nullable(),
  title: z.string(),
  description: z.string().max(QUOTE_DESCRIPTION_MAX),
  category: z.string().nullable(),
  merchant: z.string(),
  merchant_domain: z.string().nullable(),
  price: Money,
  availability: Availability,
  product_url: HttpsUrl.nullable(),
  checkout_url: HttpsUrl.nullable(),
  // The shop's own picture, for a person to look at. No agent is shown it. Quotes
  // saved before 2026-12-30 don't have one.
  image_url: HttpsUrl.nullable().default(null),
  // Whether the shop posts from the shopper's own country. From abroad, postage and
  // import charges can be extra. Null when we can't tell.
  ships_from_home: z.boolean().nullable().default(null),
  // As the listing has it. Shopify works some of these out itself and can be wrong, so
  // it is something we were told, not something we know.
  condition: Condition.nullable().default(null),
  // When the source answered, never when we stored it.
  fetched_at: z.string().datetime(),
});
export type Quote = z.infer<typeof Quote>;

// The same item looked up again. A failed lookup is a different shape, so it
// can't be mistaken for a price.
export const FreshPrice = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("fetched"),
    price: Money,
    availability: Availability,
    fetched_at: z.string().datetime(),
  }),
  z.object({ status: z.literal("unavailable"), reason: z.string() }),
]);
export type FreshPrice = z.infer<typeof FreshPrice>;

// Whether the shop's own page agreed with the quote. `unknown` is not a match.
export const StoreCheckResult = z.enum(["match", "price_differs", "currency_differs", "unknown"]);
export type StoreCheckResult = z.infer<typeof StoreCheckResult>;
