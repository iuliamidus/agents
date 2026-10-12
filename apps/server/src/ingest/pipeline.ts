import { startActiveObservation, startObservation } from "@langfuse/tracing";
import { Product } from "@openhouse/schema";
import { sql } from "drizzle-orm";
import type { Db } from "../db.js";
import { products } from "../db/schema.js";
import { jsonLdAdapter } from "./adapters/jsonld.js";
import { shopifyAdapter } from "./adapters/shopify.js";
import type { Fetcher } from "./fetcher.js";
import { RobotsDisallowedError } from "./fetcher.js";
import { toProduct } from "./normalize.js";
import type { CatalogSource, IngestSummary, SourceConfig } from "./types.js";

// Build the right adapter for a source config. This is the only place that maps
// config → adapter; there is no plugin registry (exactly two adapters, by design).
function adapterFor(source: SourceConfig, fetcher: Fetcher): CatalogSource {
  if (source.type === "shopify") {
    return shopifyAdapter(
      {
        id: source.id,
        domain: source.domain,
        currency: source.currency,
        maxPages: source.max_pages,
        rateLimitMs: source.rate_limit_ms,
      },
      fetcher,
    );
  }
  return jsonLdAdapter(
    {
      id: source.id,
      urls: source.urls,
      currency: source.currency,
      rateLimitMs: source.rate_limit_ms,
    },
    fetcher,
  );
}

// Upsert a Product into the catalog: flatten the nested value objects into columns
// (same shape as the seed) and update in place on id conflict, so re-ingesting a
// source refreshes rows rather than duplicating them.
export function upsertProduct(db: Db, product: Product): "added" | "updated" {
  const row = {
    id: product.id,
    title: product.title,
    description: product.description,
    merchant: product.merchant,
    category: product.category,
    tags: JSON.stringify(product.tags),
    imageUrl: product.image_url,
    availability: product.availability,
    priceAmountMinor: product.price.amount_minor,
    priceCurrency: product.price.currency,
    provenanceSourceId: product.provenance.source_id,
    provenanceUrl: product.provenance.url,
    provenanceFetchedAt: product.provenance.fetched_at,
  };
  const existed = db
    .select({ id: products.id })
    .from(products)
    .where(sql`${products.id} = ${product.id}`)
    .get();
  db.insert(products).values(row).onConflictDoUpdate({ target: products.id, set: row }).run();
  return existed ? "updated" : "added";
}

// Ingest one source into the catalog. Errors on individual items (bad price,
// robots-blocked page) are counted, not thrown — one bad item never aborts a run.
//
// Traced as one span per source. Observation names are static verbs per
// Langfuse's naming guidance ("ingest-source", never "ingest-allbirds"): names
// identify the operation, and the identity of the store goes in input, where it
// stays filterable without fragmenting the span tree.
export async function ingestSource(
  db: Db,
  source: SourceConfig,
  fetcher: Fetcher,
): Promise<IngestSummary> {
  const span = startObservation("ingest-source", {
    input: {
      source_id: source.id,
      type: source.type,
      merchant: source.merchant,
      currency: source.currency,
      // What we are about to hit, so a reviewer can see the actual reach of a
      // run without cross-referencing sources.yaml.
      target: source.type === "shopify" ? source.domain : `${source.urls.length} url(s)`,
    },
  });

  const summary: IngestSummary = {
    sourceId: source.id,
    added: 0,
    updated: 0,
    skipped: 0,
    errors: [],
  };
  const adapter = adapterFor(source, fetcher);
  const fetchedAt = new Date().toISOString();
  try {
    for await (const raw of adapter.discover()) {
      const candidate = toProduct(source, raw, fetchedAt);
      if (!candidate) {
        summary.skipped++;
        continue;
      }
      const parsed = Product.safeParse(candidate);
      if (!parsed.success) {
        summary.skipped++;
        continue;
      }
      const result = upsertProduct(db, parsed.data);
      summary[result]++;
    }
  } catch (err) {
    if (err instanceof RobotsDisallowedError) summary.errors.push(err.message);
    else summary.errors.push(err instanceof Error ? err.message : String(err));
  }

  // A source that yielded nothing, or was blocked by robots.txt, is a real
  // failure of that source even though the run continues — mark the span so it
  // is findable in Langfuse rather than hidden inside a green run.
  span
    .update({
      output: summary,
      level: summary.errors.length > 0 ? "WARNING" : "DEFAULT",
      statusMessage: summary.errors.length > 0 ? summary.errors.join("; ") : undefined,
    })
    .end();

  return summary;
}

// Run ingestion over every configured source. This is the root of the trace:
// one ingest run is one self-contained unit of work, which is exactly Langfuse's
// definition of a trace.
export async function runIngest(
  db: Db,
  sources: SourceConfig[],
  fetcher: Fetcher,
): Promise<IngestSummary[]> {
  return startActiveObservation("ingest-catalog", async (root) => {
    root.update({ input: { sources: sources.map((s) => s.id), source_count: sources.length } });

    const summaries: IngestSummary[] = [];
    for (const source of sources) {
      summaries.push(await ingestSource(db, source, fetcher));
    }

    const totals = summaries.reduce(
      (acc, s) => ({
        added: acc.added + s.added,
        updated: acc.updated + s.updated,
        skipped: acc.skipped + s.skipped,
        sources_with_errors: acc.sources_with_errors + (s.errors.length > 0 ? 1 : 0),
      }),
      { added: 0, updated: 0, skipped: 0, sources_with_errors: 0 },
    );

    root.update({
      output: totals,
      level: totals.sources_with_errors > 0 ? "WARNING" : "DEFAULT",
    });

    return summaries;
  });
}
