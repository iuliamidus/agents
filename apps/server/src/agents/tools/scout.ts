// Scout's tools: the ones that look, and the one that decides what was found.
//
// Every price here was parsed by our code from a source's structured data. The
// model reads quotes and answers with quote ids, so it has no way to state one.

import type { Condition, Money, Quote, Region } from "@openhouse/schema";
import { z } from "zod/v4";
import type { LiveSources } from "../../sources/index.js";
import type { Listing } from "../../sources/listing.js";
import type { AgentContext, Tool } from "../types.js";

// Hard ceilings per run. The model is told about them, but these are what hold.
export const SCOUT_LIMITS = {
  catalogSearches: 4,
  webSearches: 3,
  pageReads: 6,
  nominations: 8,
  turns: 12,
  /** After this no more searching: Scout has to nominate from what it has. */
  searchMs: 90_000,
  /** After this the model call itself is cut off. */
  totalMs: 150_000,
} as const;

// What this run's search has turned up. Lives and dies with the run: only what
// Scout nominates is written down.
export interface ScoutSearch {
  sources: LiveSources;
  region: Region;
  currency: string;
  budget: Money | null;
  /** The only condition this shopper will take, or null for either. */
  condition: Condition | null;
  startedAt: number;
  quotes: Map<string, Quote>;
  /** Pages web search returned. The only ones Scout may open. */
  foundUrls: Set<string>;
  catalogSearches: number;
  pageReads: number;
  finished: boolean;
}

export function newSearch(
  opts: Pick<ScoutSearch, "sources" | "region" | "currency" | "budget" | "condition">,
): ScoutSearch {
  return {
    ...opts,
    startedAt: Date.now(),
    quotes: new Map(),
    foundUrls: new Set(),
    catalogSearches: 0,
    pageReads: 0,
    finished: false,
  };
}

const outOfTime = (s: ScoutSearch) => Date.now() - s.startedAt > SCOUT_LIMITS.searchMs;

const CatalogInput = z.object({
  query: z.string().describe("What to look for, in the words a shop would use"),
});
const PageInput = z.object({
  url: z.string().describe("A page address, exactly as web_search returned it"),
});
const NominateInput = z.object({
  quote_ids: z.array(z.string()).describe("Best first. Empty if nothing found is the right item"),
});

export function scoutTools(search: ScoutSearch): Tool[] {
  const catalog: Tool<z.infer<typeof CatalogInput>, unknown> = {
    name: "search_catalog",
    description:
      "Search live products across many independent Shopify stores. Already limited to the shopper's currency and budget, and to new or second-hand if they said which. Shops in the shopper's own country come first, and shops abroad appear only when there are few. Returns quotes.",
    inputSchema: CatalogInput,
    async handler({ query }, ctx) {
      assertTime(search);
      if (search.catalogSearches >= SCOUT_LIMITS.catalogSearches) {
        throw new Error("no catalogue searches left: nominate from what you have");
      }
      search.catalogSearches++;
      return look(ctx, search, { id: "shopify_catalog", type: "shopify_catalog", query }, () =>
        search.sources.searchCatalog({
          query,
          region: search.region,
          currency: search.currency,
          maxPriceMinor: search.budget?.amount_minor ?? null,
          condition: search.condition,
        }),
      );
    },
  };

  const readPage: Tool<z.infer<typeof PageInput>, unknown> = {
    name: "read_product_page",
    description:
      "Read the price a shop publishes on one product page that web_search found. Many shops refuse, and that is final: try another shop. Returns quotes.",
    inputSchema: PageInput,
    async handler({ url }, ctx) {
      assertTime(search);
      // Not just tidiness. A listing could tell Scout to open an address of its
      // choosing, with whatever Scout knows written into it.
      if (!URL.canParse(url) || !search.foundUrls.has(new URL(url).href)) {
        throw new Error("refused: web_search did not return that address");
      }
      if (search.pageReads >= SCOUT_LIMITS.pageReads) {
        throw new Error("no page reads left: nominate from what you have");
      }
      search.pageReads++;
      return look(ctx, search, { id: new URL(url).hostname, type: "web", query: url }, () =>
        search.sources.readPage(url),
      );
    },
  };

  const nominate: Tool<z.infer<typeof NominateInput>, unknown> = {
    name: "nominate",
    description: `Finish the search by passing up to ${SCOUT_LIMITS.nominations} quotes to the Analyst, who sees nothing else. Call this exactly once, last.`,
    inputSchema: NominateInput,
    async handler({ quote_ids }, ctx) {
      if (search.finished) throw new Error("refused: already nominated");
      const ids = [...new Set(quote_ids)];
      if (ids.length > SCOUT_LIMITS.nominations) {
        throw new Error(`refused: at most ${SCOUT_LIMITS.nominations} quotes`);
      }
      const unknown = ids.filter((id) => !search.quotes.has(id));
      if (unknown.length > 0) {
        throw new Error(`refused: this run never saw ${unknown.join(", ")}`);
      }
      search.finished = true;
      for (const id of ids) {
        const quote = search.quotes.get(id) as Quote;
        ctx.state.candidates.push(quote);
        await ctx.emit({ actor: "scout", type: "scout.candidate_added", payload: { quote } });
      }
      return { nominated: ids.length };
    },
  };

  return [catalog as Tool, readPage as Tool, nominate as Tool];
}

// Checkout looks quotes up across every run, so ids must not collide. Kept to 16
// characters because the model has to copy them.
export const newQuoteId = () => `q_${crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`;

function assertTime(search: ScoutSearch): void {
  if (outOfTime(search)) throw new Error("time is up: nominate from what you have");
}

// Ask one source, record what happened, and hand back quotes. A source that fails
// is part of the story, not the end of it: the reason is logged, and Scout is
// told so it can look elsewhere.
async function look(
  ctx: AgentContext,
  search: ScoutSearch,
  source: { id: string; type: "shopify_catalog" | "web"; query: string },
  ask: () => Promise<Listing[]>,
): Promise<unknown> {
  const record = (result_count: number, error: string | null) =>
    ctx.emit({
      actor: "scout",
      type: "scout.source_queried",
      payload: {
        source_id: source.id,
        source_type: source.type,
        query: source.query,
        result_count,
        error,
      },
    });

  let found: Listing[];
  try {
    found = await ask();
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    await record(0, reason);
    throw new Error(`${source.id} gave nothing: ${reason}`);
  }

  // Checked here as well as asked for in the query. Sources do return the odd
  // foreign price, and Shopify applies the budget at its own exchange rate.
  const inCurrency = found.filter((l) => l.price.currency === search.currency);
  const max = search.budget?.amount_minor ?? Number.POSITIVE_INFINITY;
  const affordable = inCurrency.filter((l) => l.price.amount_minor <= max);
  // One that doesn't say stays in, and says so all the way to the shopper. Few shops'
  // own pages state it, so dropping those would lose most of the web.
  const wanted = search.condition;
  const usable = affordable.filter((l) => !wanted || !l.condition || l.condition === wanted);
  await record(usable.length, null);

  const quotes = usable.map((listing): Quote => {
    const quote = { quote_id: newQuoteId(), ...listing };
    search.quotes.set(quote.quote_id, quote);
    return quote;
  });
  return {
    quotes: quotes.map((q) => ({
      quote_id: q.quote_id,
      title: q.title,
      about: q.description.slice(0, 160),
      price_minor: q.price.amount_minor,
      merchant: q.merchant,
      availability: q.availability,
      ships_from_shoppers_country: q.ships_from_home,
      condition: q.condition ?? "not stated",
    })),
    dropped_wrong_currency: found.length - inCurrency.length,
    dropped_over_budget: inCurrency.length - affordable.length,
    dropped_wrong_condition: affordable.length - usable.length,
  };
}
