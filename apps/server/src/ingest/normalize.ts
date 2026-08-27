import type { Availability, Money, Product } from "@openhouse/schema";
import type { RawProduct, SourceConfig } from "./types.js";

// Convert a decimal price string ("105.00", "1,299.50") plus a currency into our
// canonical Money (integer minor units). Returns null if unparseable so the
// caller can skip the item rather than persist a garbage price.
export function parseMoney(priceDecimal: string, currency: string): Money | null {
  // Keep the leading minus so a negative price is detected below (stripping it
  // would silently turn "-5.00" into 5.00).
  const cleaned = priceDecimal.replace(/[^0-9.-]/g, "");
  const value = Number.parseFloat(cleaned);
  if (!Number.isFinite(value) || value < 0) return null;
  return { amount_minor: Math.round(value * 100), currency };
}

// Map a source's availability signal onto our three-state enum. Shopify gives a
// boolean; JSON-LD gives a schema.org value (URL or bare word). Unknown → treat
// as out_of_stock (safer than implying something is buyable).
export function mapAvailability(input: {
  available: boolean | null;
  availabilityText: string | null;
}): Availability {
  if (input.available !== null) return input.available ? "in_stock" : "out_of_stock";
  const text = (input.availabilityText ?? "").toLowerCase();
  if (text.includes("lowstock") || text.includes("limitedavailability")) return "low_stock";
  if (text.includes("instock") || text.includes("onlineonly")) return "in_stock";
  return "out_of_stock";
}

// Source-scoped, stable product id. Stable across re-ingests so the pipeline can
// upsert (update in place) instead of creating duplicates.
export function makeProductId(sourceId: string, nativeId: string): string {
  return `${sourceId}:${nativeId}`;
}

// Assemble a canonical Product from a RawProduct and its source. Returns null if
// the item can't produce a valid price (the one field we refuse to guess).
export function toProduct(
  source: SourceConfig,
  raw: RawProduct,
  fetchedAt: string,
): Product | null {
  const price = parseMoney(raw.priceDecimal, raw.currency ?? source.currency);
  if (!price) return null;
  return {
    id: makeProductId(source.id, raw.nativeId),
    title: raw.title,
    description: raw.description,
    price,
    merchant: source.merchant,
    category: raw.category,
    tags: raw.tags,
    image_url: raw.imageUrl,
    availability: mapAvailability(raw),
    provenance: {
      source_id: source.id,
      url: raw.url,
      fetched_at: fetchedAt,
    },
  };
}
