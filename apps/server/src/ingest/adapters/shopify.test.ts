import { describe, expect, it } from "vitest";
import { fixtureFetcher, readFixture } from "../__fixtures__/fetcher.js";
import type { RawProduct } from "../types.js";
import { shopifyAdapter } from "./shopify.js";

const productsJson = readFixture("shopify-products.json");

async function collect(iter: AsyncIterable<RawProduct>): Promise<RawProduct[]> {
  const out: RawProduct[] = [];
  for await (const x of iter) out.push(x);
  return out;
}

const config = { id: "allbirds", domain: "www.allbirds.com", currency: "USD", maxPages: 2 };

describe("shopifyAdapter", () => {
  it("yields one RawProduct per product, cheapest variant, aggregated availability", async () => {
    const fetcher = fixtureFetcher({
      "https://www.allbirds.com/products.json?limit=250&page=1": productsJson,
    });
    const items = await collect(shopifyAdapter(config, fetcher).discover());

    expect(items).toHaveLength(2);
    const [runner, socks] = items;
    if (!runner || !socks) throw new Error("expected two products");
    expect(runner.nativeId).toBe("111");
    expect(runner.priceDecimal).toBe("98.50"); // cheapest of 105.00 / 98.50
    expect(runner.available).toBe(true); // one variant available
    expect(runner.currency).toBeNull(); // Shopify omits currency
    expect(runner.description).toBe("Cozy wool shoes."); // body_html stripped
    expect(runner.url).toBe("https://www.allbirds.com/products/merino-runner");

    expect(socks.available).toBe(false); // only variant unavailable
    expect(socks.imageUrl).toBeNull();
  });

  it("stops paginating when a page returns no products", async () => {
    // page 1 has fixture data; page 2 is unmapped → fixtureFetcher returns empty.
    const fetcher = fixtureFetcher({
      "https://www.allbirds.com/products.json?limit=250&page=1": productsJson,
    });
    const items = await collect(shopifyAdapter(config, fetcher).discover());
    expect(items).toHaveLength(2); // page 2 empty → no more
  });
});
