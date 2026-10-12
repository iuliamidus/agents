// Open-web product discovery.
//
// This is how an agent finds things nobody declared for it. Two steps, and the
// split matters:
//
//   1. Claude's server-side web_search tool finds candidate product pages. The
//      model is used for what it is good at — turning an intent into queries
//      and judging which results look like buyable products.
//   2. Every candidate page is fetched through our own Fetcher and parsed with
//      the same `productsFromJsonLd` extractor the declared sources use.
//
// The model never reports a price. It reports URLs; the merchant's own
// schema.org data reports the price. That keeps CLAUDE.md rule 6 intact (we
// only ever read machine-published JSON-LD, never rendered HTML, and robots.txt
// is still enforced by the Fetcher) and it keeps hallucinated prices out of a
// system that spends money — a model that invents "£42.99" is indistinguishable
// from one that read it, right up until the checkout disagrees.
//
// Docs for the search tool read before writing this (rule 4): the server-tools
// reference in the bundled claude-api skill.

import type Anthropic from "@anthropic-ai/sdk";
import type { Fetcher } from "../fetcher.js";
import { RobotsDisallowedError } from "../fetcher.js";
import type { CatalogSource, RawProduct } from "../types.js";
import { productsFromJsonLd } from "./jsonld.js";

// Pinned: the dynamic-filtering variant, available on the Claude 5 family.
const WEB_SEARCH_TOOL = "web_search_20260209";

export interface WebSearchConfig {
  id: string;
  /** ISO-4217 the run settles in. Products priced in anything else are dropped. */
  currency: string;
  /** Hard ceiling on pages fetched per discovery, for latency and politeness. */
  maxPages?: number;
  /** Max searches the model may run. */
  maxSearches?: number;
  rateLimitMs?: number;
}

export interface WebSearchDeps {
  /** Raw Anthropic client: the search tool is server-side, so this bypasses the
   *  LlmClient seam, which models our own tool loop rather than Anthropic's. */
  anthropic: Anthropic;
  fetcher: Fetcher;
  model?: string;
}

// Pull every URL the search tool returned. Results arrive as content blocks on a
// normal response, not as a client-side tool call we have to execute.
export function searchResultUrls(content: Anthropic.ContentBlock[]): string[] {
  const urls: string[] = [];
  for (const block of content) {
    if (block.type !== "web_search_tool_result") continue;
    const results = (block as { content?: unknown }).content;
    // A failed search returns a single error *object* where a success returns an
    // *array*. Branch on that before indexing, or an outage reads as a crash.
    if (!Array.isArray(results)) continue;
    for (const r of results) {
      const url = (r as { url?: unknown }).url;
      if (typeof url === "string" && url.startsWith("https://")) urls.push(url);
    }
  }
  return [...new Set(urls)];
}

export function webSearchAdapter(
  config: WebSearchConfig,
  deps: WebSearchDeps,
): CatalogSource & { lastQueries: string[] } {
  const maxPages = config.maxPages ?? 8;
  const state = { lastQueries: [] as string[] };

  async function* discover(query?: string): AsyncIterable<RawProduct> {
    if (!query) return;

    const response = await deps.anthropic.messages.create({
      model: deps.model ?? "claude-opus-5",
      max_tokens: 4000,
      system: [
        "You find product pages a shopper could actually buy from.",
        `Search the web for products matching the request, priced in ${config.currency}.`,
        "Prefer individual product pages on retailers' own sites over listicles,",
        "marketplaces, reviews and category pages — a page about one product is",
        "what can be bought; an article about ten is not.",
        "Do not state prices. Finding the pages is the whole task; the prices are",
        "read from the merchants' own structured data afterwards.",
      ].join(" "),
      messages: [{ role: "user", content: query }],
      tools: [
        {
          type: WEB_SEARCH_TOOL,
          name: "web_search",
          max_uses: config.maxSearches ?? 3,
        } as unknown as Anthropic.Tool,
      ],
    });

    state.lastQueries = [query];
    const urls = searchResultUrls(response.content).slice(0, maxPages);

    for (const pageUrl of urls) {
      let html: string;
      try {
        html = await deps.fetcher.fetchText(pageUrl, {
          sourceId: config.id,
          rateLimitMs: config.rateLimitMs,
        });
      } catch (err) {
        // A page that blocks us, 404s or times out is normal on the open web.
        // One bad result must not end discovery — the same resilience rule the
        // declared sources follow.
        if (!(err instanceof RobotsDisallowedError)) {
          console.warn(`websearch: skipping ${pageUrl}: ${String(err)}`);
        }
        continue;
      }

      for (const product of productsFromJsonLd(html, pageUrl)) {
        // The currency must come from the merchant's own data. We cannot declare
        // one for a store we did not choose, and a product whose currency we
        // guessed is a product the Guardian would be capping against a number
        // nobody verified. Finisterre's feed taught this the expensive way.
        if (!product.currency) continue;
        if (product.currency.toUpperCase() !== config.currency.toUpperCase()) continue;
        if (!product.title || !product.priceDecimal) continue;
        yield product;
      }
    }
  }

  return {
    id: config.id,
    type: "websearch",
    discover,
    get lastQueries() {
      return state.lastQueries;
    },
  };
}
