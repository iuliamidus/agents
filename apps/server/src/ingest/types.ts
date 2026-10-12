import { z } from "zod";

// Ingestion is adapter-internal to the server, so these types live here — not in
// @openhouse/schema, which holds our shared DOMAIN types (Product is there). A
// `RawProduct` is the pre-normalization shape an adapter yields; `normalize()`
// turns it into a canonical `Product`.

export type SourceType = "shopify" | "jsonld" | "websearch";

// What an adapter emits per item: close to the source, strings not yet coerced.
// `normalize.ts` maps this into a validated Product (price → minor units,
// availability → our enum, id + provenance assigned).
export interface RawProduct {
  nativeId: string; // the store's own id or SKU — basis of our stable product id
  title: string;
  description: string;
  priceDecimal: string; // e.g. "105.00"; parsed to minor units at normalize time
  currency: string | null; // JSON-LD may carry priceCurrency; Shopify does not
  category: string | null;
  tags: string[];
  imageUrl: string | null;
  available: boolean | null; // Shopify variant availability
  availabilityText: string | null; // JSON-LD schema.org availability (URL or word)
  url: string | null; // product page — becomes provenance.url and a deep link
}

// A source of catalog data. Exactly two implementations exist (shopify, jsonld);
// this is deliberately NOT a plugin system.
export interface CatalogSource {
  readonly id: string;
  readonly type: SourceType;
  discover(query?: string): AsyncIterable<RawProduct>;
}

// ── sources.yaml schema (Zod-validated) ──────────────────────────────────────

const BaseSource = z.object({
  id: z.string().min(1),
  merchant: z.string().min(1),
  // Required: Shopify's products.json omits currency, and JSON-LD offers often do
  // too, so the source declares its settlement currency (ISO-4217).
  currency: z.string().length(3),
  rate_limit_ms: z.number().int().nonnegative().optional(),
});

const ShopifySource = BaseSource.extend({
  type: z.literal("shopify"),
  domain: z.string().min(1), // e.g. "www.allbirds.com"
  max_pages: z.number().int().positive().default(3),
});

const JsonLdSource = BaseSource.extend({
  type: z.literal("jsonld"),
  urls: z.array(z.string().url()).min(1), // product page URLs to read JSON-LD from
});

export const SourceConfig = z.discriminatedUnion("type", [ShopifySource, JsonLdSource]);
export type SourceConfig = z.infer<typeof SourceConfig>;

export const SourcesFile = z.object({
  sources: z.array(SourceConfig).min(1),
});
export type SourcesFile = z.infer<typeof SourcesFile>;

export type IngestSummary = {
  sourceId: string;
  added: number;
  updated: number;
  skipped: number;
  errors: string[];
};
