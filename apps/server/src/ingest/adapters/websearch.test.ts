import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import type { Fetcher } from "../fetcher.js";
import { RobotsDisallowedError } from "../fetcher.js";
import { searchResultUrls, webSearchAdapter } from "./websearch.js";

function page(opts: { name: string; price: string; currency?: string }): string {
  const offers: Record<string, unknown> = { "@type": "Offer", price: opts.price };
  if (opts.currency) offers.priceCurrency = opts.currency;
  return `<html><head><script type="application/ld+json">${JSON.stringify({
    "@context": "https://schema.org",
    "@type": "Product",
    name: opts.name,
    sku: opts.name.toLowerCase().replace(/\W+/g, "-"),
    description: "A thing.",
    offers,
  })}</script></head><body>irrelevant markup</body></html>`;
}

function stubAnthropic(urls: string[]): Anthropic {
  return {
    messages: {
      async create() {
        return {
          content: [
            { type: "web_search_tool_result", content: urls.map((url) => ({ url, title: url })) },
          ],
        };
      },
    },
  } as unknown as Anthropic;
}

function stubFetcher(pages: Record<string, string | Error>): Fetcher {
  return {
    async fetchText(url: string) {
      const hit = pages[url];
      if (hit === undefined) throw new Error(`404 ${url}`);
      if (hit instanceof Error) throw hit;
      return hit;
    },
    async fetchJson() {
      throw new Error("not used");
    },
  };
}

async function collect(it: AsyncIterable<{ title: string; currency: string | null }>) {
  const out = [];
  for await (const x of it) out.push(x);
  return out;
}

describe("searchResultUrls", () => {
  it("collects unique https urls from search result blocks", () => {
    const urls = searchResultUrls([
      { type: "text", text: "ignored" },
      {
        type: "web_search_tool_result",
        content: [{ url: "https://a.example/p/1" }, { url: "https://a.example/p/1" }],
      },
      { type: "web_search_tool_result", content: [{ url: "https://b.example/p/2" }] },
    ] as unknown as Anthropic.ContentBlock[]);

    expect(urls).toEqual(["https://a.example/p/1", "https://b.example/p/2"]);
  });

  // A failed web search returns a single error object where a success returns an
  // array. Indexing that without checking turns an outage into a crash.
  it("survives an error-shaped result instead of an array", () => {
    const urls = searchResultUrls([
      { type: "web_search_tool_result", content: { error_code: "max_uses_exceeded" } },
    ] as unknown as Anthropic.ContentBlock[]);
    expect(urls).toEqual([]);
  });
});

describe("webSearchAdapter", () => {
  const deps = (pages: Record<string, string | Error>, urls = Object.keys(pages)) => ({
    anthropic: stubAnthropic(urls),
    fetcher: stubFetcher(pages),
  });

  it("yields products parsed from the merchant's own JSON-LD", async () => {
    const pages = {
      "https://shop.example/p/hat": page({ name: "Wool Hat", price: "29.99", currency: "GBP" }),
    };
    const adapter = webSearchAdapter({ id: "websearch", currency: "GBP" }, deps(pages));

    const found = await collect(adapter.discover("wool hat"));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ title: "Wool Hat", priceDecimal: "29.99", currency: "GBP" });
  });

  // The whole point of the two-step design: the model supplies URLs, the
  // merchant supplies the price. A product whose currency we would have to guess
  // is a product the Guardian would cap against an unverified number.
  it("drops a product whose JSON-LD states no currency", async () => {
    const pages = { "https://shop.example/p/x": page({ name: "Mystery", price: "10.00" }) };
    const adapter = webSearchAdapter({ id: "websearch", currency: "GBP" }, deps(pages));

    expect(await collect(adapter.discover("mystery"))).toHaveLength(0);
  });

  it("drops a product priced in another currency", async () => {
    const pages = {
      "https://shop.example/p/y": page({ name: "Dollar Hat", price: "30.00", currency: "USD" }),
    };
    const adapter = webSearchAdapter({ id: "websearch", currency: "GBP" }, deps(pages));

    expect(await collect(adapter.discover("hat"))).toHaveLength(0);
  });

  it("keeps going when a page is robots-blocked or errors", async () => {
    const pages = {
      "https://blocked.example/p/1": new RobotsDisallowedError("https://blocked.example/p/1"),
      "https://broken.example/p/2": new Error("500"),
      "https://good.example/p/3": page({ name: "Good Hat", price: "19.99", currency: "GBP" }),
    };
    const adapter = webSearchAdapter({ id: "websearch", currency: "GBP" }, deps(pages));

    const found = await collect(adapter.discover("hat"));
    expect(found.map((f) => f.title)).toEqual(["Good Hat"]);
  });

  it("honours the page ceiling so one brief cannot fetch the whole web", async () => {
    const pages: Record<string, string> = {};
    for (let i = 0; i < 20; i++) {
      pages[`https://shop.example/p/${i}`] = page({
        name: `Hat ${i}`,
        price: "9.99",
        currency: "GBP",
      });
    }
    const adapter = webSearchAdapter(
      { id: "websearch", currency: "GBP", maxPages: 3 },
      deps(pages),
    );

    expect(await collect(adapter.discover("hat"))).toHaveLength(3);
  });

  it("returns nothing without a query — discovery is query-driven by definition", async () => {
    const adapter = webSearchAdapter({ id: "websearch", currency: "GBP" }, deps({}));
    expect(await collect(adapter.discover())).toHaveLength(0);
  });
});
