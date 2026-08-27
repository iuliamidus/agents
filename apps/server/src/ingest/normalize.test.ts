import { describe, expect, it } from "vitest";
import { makeProductId, mapAvailability, parseMoney, toProduct } from "./normalize.js";
import type { RawProduct, SourceConfig } from "./types.js";

describe("parseMoney", () => {
  it("converts a decimal string to integer minor units", () => {
    expect(parseMoney("105.00", "USD")).toEqual({ amount_minor: 10500, currency: "USD" });
    expect(parseMoney("98.50", "USD")).toEqual({ amount_minor: 9850, currency: "USD" });
  });

  it("strips currency symbols and thousands separators", () => {
    expect(parseMoney("£1,299.99", "GBP")).toEqual({ amount_minor: 129999, currency: "GBP" });
  });

  it("returns null for unparseable or negative input", () => {
    expect(parseMoney("free", "USD")).toBeNull();
    expect(parseMoney("-5.00", "USD")).toBeNull();
  });
});

describe("mapAvailability", () => {
  it("maps a Shopify boolean", () => {
    expect(mapAvailability({ available: true, availabilityText: null })).toBe("in_stock");
    expect(mapAvailability({ available: false, availabilityText: null })).toBe("out_of_stock");
  });

  it("maps schema.org availability text", () => {
    expect(
      mapAvailability({ available: null, availabilityText: "https://schema.org/InStock" }),
    ).toBe("in_stock");
    expect(
      mapAvailability({ available: null, availabilityText: "https://schema.org/LowStock" }),
    ).toBe("low_stock");
    expect(
      mapAvailability({ available: null, availabilityText: "https://schema.org/OutOfStock" }),
    ).toBe("out_of_stock");
  });

  it("defaults unknown signals to out_of_stock", () => {
    expect(mapAvailability({ available: null, availabilityText: null })).toBe("out_of_stock");
  });
});

describe("makeProductId", () => {
  it("namespaces native id under the source id", () => {
    expect(makeProductId("allbirds", "111")).toBe("allbirds:111");
  });
});

describe("toProduct", () => {
  const source: SourceConfig = {
    type: "shopify",
    id: "allbirds",
    merchant: "Allbirds",
    currency: "USD",
    domain: "www.allbirds.com",
    max_pages: 1,
  };
  const raw: RawProduct = {
    nativeId: "111",
    title: "Runner",
    description: "shoe",
    priceDecimal: "98.50",
    currency: null,
    category: "Shoes",
    tags: ["wool"],
    imageUrl: "https://cdn.example/x.png",
    available: true,
    availabilityText: null,
    url: "https://www.allbirds.com/products/runner",
  };

  it("assembles a valid Product with provenance and source currency", () => {
    const p = toProduct(source, raw, "2026-08-09T00:00:00.000Z");
    expect(p).not.toBeNull();
    expect(p?.id).toBe("allbirds:111");
    expect(p?.price).toEqual({ amount_minor: 9850, currency: "USD" });
    expect(p?.merchant).toBe("Allbirds");
    expect(p?.provenance).toEqual({
      source_id: "allbirds",
      url: "https://www.allbirds.com/products/runner",
      fetched_at: "2026-08-09T00:00:00.000Z",
    });
  });

  it("prefers the raw product's own currency over the source default", () => {
    const p = toProduct(source, { ...raw, currency: "EUR" }, "2026-08-09T00:00:00.000Z");
    expect(p?.price.currency).toBe("EUR");
  });

  it("returns null when the price cannot be parsed", () => {
    expect(
      toProduct(source, { ...raw, priceDecimal: "n/a" }, "2026-08-09T00:00:00.000Z"),
    ).toBeNull();
  });
});
