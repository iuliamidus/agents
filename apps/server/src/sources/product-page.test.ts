import { describe, expect, it } from "vitest";
import { listingsFromPage, parsePriceMinor } from "./product-page.js";

const URL_ = "https://www.shop.example/p/pot";
const AT = "2026-12-28T10:00:00.000Z";
const page = (...nodes: unknown[]) =>
  nodes.map((n) => `<script type="application/ld+json">${JSON.stringify(n)}</script>`).join("\n");
const offer = (price: unknown, over = {}) => ({
  "@type": "Offer",
  price,
  priceCurrency: "GBP",
  availability: "https://schema.org/InStock",
  ...over,
});
const product = (offers: unknown, over = {}) => ({
  "@type": "Product",
  name: "Cast iron pot",
  offers,
  ...over,
});
const read = (html: string, url = URL_) =>
  listingsFromPage(html, url, AT).map((l) => [l.title, l.price.amount_minor]);

describe("listingsFromPage", () => {
  it("reads a plain product, and names the shop by its address", () => {
    const [found] = listingsFromPage(page(product(offer("39.99"))), URL_, AT);
    expect(found).toMatchObject({
      source: "web",
      merchant: "shop.example",
      price: { amount_minor: 3999, currency: "GBP" },
      availability: "in_stock",
      checkout_url: null,
      fetched_at: AT,
    });
  });

  it.each([
    ["https://schema.org/NewCondition", "new"],
    ["UsedCondition", "secondhand"],
    ["http://schema.org/RefurbishedCondition", "secondhand"],
    ["DamagedCondition", null],
    [undefined, null],
  ])("reads the condition %s as %s, from the offer or the product", (itemCondition, expected) => {
    const condition = (html: string) => listingsFromPage(html, URL_, AT)[0]?.condition;
    expect(condition(page(product(offer("39.99", { itemCondition }))))).toBe(expected);
    expect(condition(page(product(offer("39.99"), { itemCondition })))).toBe(expected);
  });

  it.each([
    ["a link", "https://cdn.example/a.jpg", "https://cdn.example/a.jpg"],
    [
      "a list",
      ["https://cdn.example/a.jpg", "https://cdn.example/b.jpg"],
      "https://cdn.example/a.jpg",
    ],
    [
      "an object",
      { "@type": "ImageObject", contentUrl: "https://cdn.example/a.jpg" },
      "https://cdn.example/a.jpg",
    ],
    ["a relative link", "/a.jpg", "https://www.shop.example/a.jpg"],
    ["an unsafe link", "javascript:alert(1)", null],
    ["missing", undefined, null],
  ])("reads the picture when it is %s", (_, image, expected) => {
    const [found] = listingsFromPage(page(product(offer(20), { image })), URL_, AT);
    expect(found?.image_url).toBe(expected);
  });

  it("looks inside @graph, and survives a broken block", () => {
    const html = `<script type="application/ld+json">{oops</script>${page({ "@graph": [product(offer(20))] })}`;
    expect(read(html)).toEqual([["Cast iron pot", 2000]]);
  });

  it("labels variants that cost different amounts", () => {
    const offers = [offer(40, { name: "20cm" }), offer(60, { sku: "POT-28" })];
    expect(read(page(product(offers)))).toEqual([
      ["Cast iron pot (20cm)", 4000],
      ["Cast iron pot (POT-28)", 6000],
    ]);
  });

  it("reports nothing when prices differ and it can't say what each is for", () => {
    expect(read(page(product([offer(40), offer(60)])))).toEqual([]);
  });

  it("takes only the variant the link points at", () => {
    const offers = [offer(40, { url: "/p/pot?variant=1" }), offer(60, { url: "/p/pot?variant=2" })];
    expect(read(page(product(offers)), `${URL_}?variant=2`)).toEqual([["Cast iron pot", 6000]]);
  });

  it("collapses one price across all variants into one listing", () => {
    const offers = [offer(40, { sku: "a" }), offer(40, { sku: "b" })];
    expect(read(page(product(offers)))).toEqual([["Cast iron pot", 4000]]);
  });

  it("refuses a price range, which nobody can pay", () => {
    const range = { "@type": "AggregateOffer", lowPrice: 10, highPrice: 90, priceCurrency: "GBP" };
    expect(read(page(product(range)))).toEqual([]);
    expect(read(page(product({ ...range, highPrice: 10 })))).toEqual([["Cast iron pot", 1000]]);
  });

  it("reads the variants of a ProductGroup", () => {
    const group = {
      "@type": "ProductGroup",
      name: "Pot",
      hasVariant: [
        product(offer(40), { name: "Pot 20cm", sku: "s" }),
        product(offer(60), { name: "Pot 28cm", sku: "l" }),
      ],
    };
    expect(read(page(group)).map(([, price]) => price)).toEqual([4000, 6000]);
  });

  it("never guesses a missing currency", () => {
    expect(read(page(product(offer(40, { priceCurrency: undefined }))))).toEqual([]);
  });
});

describe("parsePriceMinor", () => {
  it.each([
    ["1,299.50", 129950],
    [19.99, 1999],
    ["0", 0],
  ])("reads %s", (input, minor) => expect(parsePriceMinor(input)).toBe(minor));

  it.each(["12,99", "-5", "from £10", "", null, "1e3"])("refuses %s", (input) =>
    expect(parsePriceMinor(input)).toBeNull(),
  );
});
