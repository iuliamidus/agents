// Open-web discovery: the step where the agent enlarges its own catalogue.
//
// Deliberately placed *before* Scout rather than inside it. Discovery writes
// products into the catalogue; Scout then searches the catalogue exactly as it
// always did. Two things fall out of that ordering:
//
//   * Scout stays deterministic over whatever is in the catalogue, so the
//     reproducibility it was built for survives.
//   * Discovered products persist, so a second run on a similar brief is fast
//     and offline, and the Guardian later evaluates them as ordinary catalogue
//     items with ordinary provenance.
//
// Discovery is opt-in per run. It costs a web search, several page fetches and
// tens of seconds, and a run that does not need it should not pay for it.

import type Anthropic from "@anthropic-ai/sdk";
import { startObservation } from "@langfuse/tracing";
import { Product } from "@openhouse/schema";
import { webSearchAdapter } from "../ingest/adapters/websearch.js";
import type { Fetcher } from "../ingest/fetcher.js";
import { toProduct } from "../ingest/normalize.js";
import { upsertProduct } from "../ingest/pipeline.js";
import type { AgentContext } from "./types.js";

export interface DiscoveryDeps {
  anthropic: Anthropic;
  fetcher: Fetcher;
  maxPages?: number;
}

export const WEB_SOURCE_ID = "websearch";

export async function runDiscovery(
  ctx: AgentContext,
  deps: DiscoveryDeps,
  currency: string,
): Promise<number> {
  const intent = ctx.state.intent;
  if (!intent) throw new Error("discovery ran before the brief was parsed");

  const span = startObservation(
    "discover-web",
    { input: { item: intent.item } },
    { asType: "retriever" },
  );

  const adapter = webSearchAdapter(
    { id: WEB_SOURCE_ID, currency, maxPages: deps.maxPages },
    { anthropic: deps.anthropic, fetcher: deps.fetcher },
  );

  // The query is the structured intent, not the raw brief: the brief has already
  // been read once, and re-reading it here would be a second, divergent
  // interpretation of the same sentence.
  const query = [intent.item, ...intent.preferences, ...intent.constraints].join(", ");
  const fetchedAt = new Date().toISOString();

  let added = 0;
  try {
    for await (const raw of adapter.discover(query)) {
      const candidate = toProduct(
        { id: WEB_SOURCE_ID, merchant: hostOf(raw.url), currency, type: "jsonld", urls: [] },
        raw,
        fetchedAt,
      );
      if (!candidate) continue;
      const parsed = Product.safeParse(candidate);
      if (!parsed.success) continue;
      upsertProduct(ctx.db, parsed.data);
      added++;
    }
  } catch (err) {
    // Discovery failing is a degraded run, not a failed one: the declared
    // catalogue is still there and Scout can still shop it.
    const message = err instanceof Error ? err.message : String(err);
    span.update({ level: "WARNING", statusMessage: message }).end();
    await ctx.emit({
      actor: "scout",
      type: "scout.source_queried",
      payload: { source_id: WEB_SOURCE_ID, source_type: "web", query, result_count: 0 },
    });
    return 0;
  }

  span.update({ output: { products_found: added } }).end();

  // Recorded as a source query like any other, so the trail shows the agent
  // reached outside its declared sources and what that yielded.
  await ctx.emit({
    actor: "scout",
    type: "scout.source_queried",
    payload: { source_id: WEB_SOURCE_ID, source_type: "web", query, result_count: added },
  });

  return added;
}

// The merchant name is the page's host. Honest rather than clever: we genuinely
// do not know the trading name of a store we found mid-run, and inventing one
// would put a guess in the audit trail next to a real price.
function hostOf(url: string | null): string {
  if (!url) return "unknown";
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return "unknown";
  }
}
