import { z } from "zod";
import { Money } from "./primitives";
import { Availability } from "./products";

// How a run ends, chosen when it starts. `human` stops at the real store's own
// checkout link; `sandbox` settles through our ACP merchant in Stripe test mode.
export const RunMode = z.enum(["human", "sandbox"]);
export type RunMode = z.infer<typeof RunMode>;

// Where a price was read. `web` is a page an agent found for itself, which
// carries different trust from a catalogue API and must stay distinguishable.
export const QuoteSource = z.enum([
  "shopify_catalog",
  "web",
  // Transitional: a price read back from the ingested products table rather than
  // live. Goes when that table does (W3b). Until then it is labelled as what it
  // is, because calling a stored price live would be a lie in the audit trail.
  "stored_catalogue",
]);
export type QuoteSource = z.infer<typeof QuoteSource>;

// Links here are rendered for a human to click, and they come from third
// parties. `.url()` alone accepts `javascript:`, so the scheme is pinned.
export const HttpsUrl = z
  .string()
  .url()
  .regex(/^https:\/\//i, "must be an https URL");

// Third-party text, kept only as an excerpt: enough to show a reviewer what the
// Analyst read (including an injected instruction), not a copy of the listing.
export const QUOTE_DESCRIPTION_MAX = 600;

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
  // When the source answered, never when we stored it.
  fetched_at: z.string().datetime(),
});
export type Quote = z.infer<typeof Quote>;
