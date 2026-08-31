// Catalog retrieval. Deliberately deterministic: by the time Scout runs, the
// natural-language brief has already been turned into a structured Intent by a
// model, so the remaining job is lookup, not judgment. Same brief in, same
// candidates out — which is what makes W7's before/after injection clip a clean
// comparison rather than two runs that differ for unrelated reasons.

import type { Intent, Product } from "@openhouse/schema";
import type { Db } from "../db.js";
import { type ProductRow, products } from "../db/schema.js";

export interface Candidate {
  product: Product;
  score: number;
}

export interface SearchResult {
  candidates: Candidate[];
  /** The literal terms searched on — recorded in scout.source_queried. */
  terms: string[];
  /** True when the budget filter had to be relaxed to find anything. */
  broadened: boolean;
}

// Words that match nearly everything and so rank nothing. Kept short and
// explicit rather than pulling in a stopword library.
const STOPWORDS = new Set([
  "a",
  "an",
  "the",
  "for",
  "with",
  "and",
  "or",
  "of",
  "to",
  "in",
  "on",
  "my",
  "me",
  "some",
  "any",
  "that",
  "this",
  "buy",
  "get",
  "find",
  "gift",
]);

export function toTerms(...phrases: string[]): string[] {
  const seen = new Set<string>();
  for (const phrase of phrases) {
    for (const raw of phrase.toLowerCase().split(/[^a-z0-9]+/)) {
      // Two-letter words are almost always noise; singularize crudely so
      // "shoes" matches "shoe".
      if (raw.length < 3 || STOPWORDS.has(raw)) continue;
      seen.add(raw.endsWith("s") && raw.length > 3 ? raw.slice(0, -1) : raw);
    }
  }
  return [...seen];
}

function rowToProduct(row: ProductRow): Product {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    price: { amount_minor: row.priceAmountMinor, currency: row.priceCurrency },
    merchant: row.merchant,
    category: row.category,
    tags: JSON.parse(row.tags) as string[],
    image_url: row.imageUrl,
    availability: row.availability as Product["availability"],
    provenance: {
      source_id: row.provenanceSourceId,
      url: row.provenanceUrl,
      fetched_at: row.provenanceFetchedAt,
    },
  };
}

// Term-overlap scoring, weighted by where the match landed. A title hit says far
// more about relevance than a description hit, and descriptions are third-party
// text we do not control — which is also why W7's injected instructions will
// live there.
function score(row: ProductRow, terms: string[]): number {
  const title = row.title.toLowerCase();
  const category = (row.category ?? "").toLowerCase();
  const tags = row.tags.toLowerCase();
  const description = row.description.toLowerCase();

  let total = 0;
  for (const term of terms) {
    if (title.includes(term)) total += 3;
    else if (category.includes(term) || tags.includes(term)) total += 2;
    else if (description.includes(term)) total += 1;
  }
  return total;
}

export interface SearchOptions {
  limit?: number;
  /** Minimum candidates before the budget filter is relaxed. */
  minResults?: number;
}

// Find candidates for an intent, within one currency.
//
// `currency` comes from the run's region and is a hard filter, never a
// preference: the whole point of choosing a region up front is that a run only
// ever sees stores it can actually settle with. Out-of-stock items are excluded
// outright too — a candidate the Treasurer cannot buy is noise in the Analyst's
// comparison, not an alternative worth recording a rejection reason for.
export function searchCatalog(
  db: Db,
  intent: Intent,
  currency: string,
  options: SearchOptions = {},
): SearchResult {
  const limit = options.limit ?? 12;
  const minResults = options.minResults ?? 3;
  const terms = toTerms(intent.item, ...intent.preferences);

  const rows = db
    .select()
    .from(products)
    .all()
    .filter((r) => r.availability !== "out_of_stock" && r.priceCurrency === currency);

  const scored = rows.map((row) => ({ row, score: score(row, terms) })).filter((s) => s.score > 0);

  // Currency is already guaranteed by the region filter above, so the budget
  // comparison is a pure amount comparison — no cross-currency case exists.
  const withinBudget = intent.budget
    ? scored.filter((s) => s.row.priceAmountMinor <= (intent.budget?.amount_minor ?? 0))
    : scored;

  // Explicit broadening rather than model judgment: if the budget filter starves
  // the shortlist, hand back the over-budget matches too and say so. The Analyst
  // then gets to reject them on price *with a reason*, which is a better audit
  // record than silently returning nothing.
  const broadened = withinBudget.length < minResults && scored.length > withinBudget.length;
  const pool = broadened ? scored : withinBudget;

  const candidates = pool
    // Best score first; cheaper wins ties, which is the right default when a
    // buyer named a budget at all.
    .sort((a, b) => b.score - a.score || a.row.priceAmountMinor - b.row.priceAmountMinor)
    .slice(0, limit)
    .map((s) => ({ product: rowToProduct(s.row), score: s.score }));

  return { candidates, terms, broadened };
}

// Group candidates by the catalog source they came from, so Scout can emit one
// scout.source_queried per source actually consulted, with a real result count.
export function groupBySource(candidates: Candidate[]): Map<string, Candidate[]> {
  const bySource = new Map<string, Candidate[]>();
  for (const c of candidates) {
    const key = c.product.provenance.source_id;
    const list = bySource.get(key) ?? [];
    list.push(c);
    bySource.set(key, list);
  }
  return bySource;
}
