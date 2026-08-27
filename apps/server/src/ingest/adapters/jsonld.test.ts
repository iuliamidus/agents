import { describe, expect, it } from "vitest";
import { fixtureFetcher, readFixture } from "../__fixtures__/fetcher.js";
import type { RawProduct } from "../types.js";
import { jsonLdAdapter } from "./jsonld.js";

async function collect(iter: AsyncIterable<RawProduct>): Promise<RawProduct[]> {
  const out: RawProduct[] = [];
  for await (const x of iter) out.push(x);
  return out;
}

describe("jsonLdAdapter", () => {
  it("extracts a Product from a top-level Offer, first image, priceCurrency", async () => {
    const url = "https://shop.example/mug";
    const fetcher = fixtureFetcher({ [url]: readFixture("product-jsonld.html") });
    const items = await collect(
      jsonLdAdapter({ id: "shop", urls: [url], currency: "GBP" }, fetcher).discover(),
    );

    expect(items).toHaveLength(1);
    const mug = items[0];
    if (!mug) throw new Error("expected a product");
    expect(mug.nativeId).toBe("MUG-350"); // sku preferred
    expect(mug.title).toBe("Stoneware Mug");
    expect(mug.priceDecimal).toBe("24.99");
    expect(mug.currency).toBe("EUR"); // from priceCurrency, overrides source GBP
    expect(mug.availabilityText).toBe("https://schema.org/InStock");
    expect(mug.imageUrl).toBe("https://cdn.example/mug-1.jpg"); // first of array
    expect(mug.category).toBe("Kitchen");
  });

  it("handles @graph wrapping and AggregateOffer (lowPrice)", async () => {
    const url = "https://shop.example/teapot";
    const fetcher = fixtureFetcher({ [url]: readFixture("product-graph-jsonld.html") });
    const items = await collect(
      jsonLdAdapter({ id: "shop", urls: [url], currency: "GBP" }, fetcher).discover(),
    );

    expect(items).toHaveLength(1);
    const teapot = items[0];
    if (!teapot) throw new Error("expected a product");
    expect(teapot.nativeId).toBe("TEA-800");
    expect(teapot.priceDecimal).toBe("49.00"); // AggregateOffer lowPrice
    expect(teapot.currency).toBe("GBP");
    expect(teapot.availabilityText).toBe("https://schema.org/LowStock");
  });

  it("skips pages with no parseable JSON-LD Product", async () => {
    const url = "https://shop.example/blank";
    const fetcher = fixtureFetcher({ [url]: "<html><body>no structured data</body></html>" });
    const items = await collect(
      jsonLdAdapter({ id: "shop", urls: [url], currency: "GBP" }, fetcher).discover(),
    );
    expect(items).toHaveLength(0);
  });
});
