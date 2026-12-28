import {
  type Product,
  QUOTE_DESCRIPTION_MAX,
  type Quote,
  type QuoteSource,
} from "@openhouse/schema";
import { WEB_SOURCE_ID } from "./discover.js";

// Transitional, like the `stored_catalogue` source it writes: turns a row of the
// ingested catalogue into the Quote the rest of the pipeline works with. Live
// Scout replaces it with quotes parsed straight from a source's response (W3b).

// Products found by open-web discovery sit in the same table as the declared
// stores, but a reviewer must still be able to tell them apart.
export function sourceOf(sourceId: string): QuoteSource {
  return sourceId === WEB_SOURCE_ID ? "web" : "stored_catalogue";
}

export function quoteFromProduct(p: Product): Quote {
  // Only https links may reach a human (see HttpsUrl). A stored http link is
  // dropped rather than failing the whole candidate.
  const url = p.provenance.url?.toLowerCase().startsWith("https://") ? p.provenance.url : null;
  return {
    quote_id: `q_${crypto.randomUUID()}`,
    source: sourceOf(p.provenance.source_id),
    product_ref: p.id,
    variant_ref: null, // ingestion never recorded which variant it priced
    title: p.title,
    description: p.description.slice(0, QUOTE_DESCRIPTION_MAX),
    category: p.category,
    merchant: p.merchant,
    merchant_domain: url ? new URL(url).host.replace(/^www\./, "") : null,
    price: p.price,
    availability: p.availability,
    product_url: url,
    checkout_url: null,
    // When the row was ingested, however long ago. Not now.
    fetched_at: p.provenance.fetched_at,
  };
}
