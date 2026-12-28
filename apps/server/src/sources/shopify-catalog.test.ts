import { describe, expect, it } from "vitest";
import { parseCatalogReply, searchShopifyCatalog } from "./shopify-catalog.js";

// The shape of a real reply (recorded 2026-12-28), with an invented shop.
const variant = {
  id: "gid://shopify/ProductVariant/1",
  title: "Merino Jumper",
  description: { plain: "Warm." },
  url: "https://www.knitwear.example/products/merino?variant=1",
  checkout_url: "https://www.knitwear.example/buy/1:1",
  price: { amount: 5940, currency: "GBP" },
  availability: { available: true },
  options: [{ name: "Size", label: "Extra small (XS)" }],
  seller: {
    name: "Knitwear Co",
    domain: "knit.myshopify.com",
    url: "https://www.knitwear.example",
  },
};
const reply = (...variants: unknown[]) => ({
  jsonrpc: "2.0",
  id: 1,
  result: { structuredContent: { products: [{ id: "gid://shopify/p/a", variants }] } },
});
const AT = "2026-12-28T10:00:00.000Z";

describe("the Shopify catalogue", () => {
  it("turns a variant into a listing whose title says which size it is", () => {
    expect(parseCatalogReply(reply(variant), AT)).toEqual([
      expect.objectContaining({
        source: "shopify_catalog",
        product_ref: "gid://shopify/p/a",
        variant_ref: "gid://shopify/ProductVariant/1",
        title: "Merino Jumper (Size: Extra small (XS))",
        merchant: "Knitwear Co",
        merchant_domain: "knitwear.example",
        price: { amount_minor: 5940, currency: "GBP" },
        availability: "in_stock",
        checkout_url: variant.checkout_url,
      }),
    ]);
  });

  it("skips a malformed variant and drops an unsafe link, keeping the rest", () => {
    const noPrice = { ...variant, price: undefined };
    const badLink = { ...variant, checkout_url: "javascript:alert(1)" };
    const found = parseCatalogReply(reply(noPrice, badLink), AT);
    expect(found).toHaveLength(1);
    expect(found[0]?.checkout_url).toBeNull();
  });

  // An error must not read as "no products": that would blame the shops.
  it.each([
    { error: { message: "bad profile" } },
    { result: { isError: true } },
    { result: {} },
    "nonsense",
  ])("throws on an error reply", (body) => {
    expect(() => parseCatalogReply(body, AT)).toThrow(/Shopify/);
  });

  it("asks for the shopper's country and currency, a little over budget", async () => {
    let sent = "";
    const post = (async (_url: string, init: RequestInit) => {
      sent = String(init.body);
      return Response.json(reply(variant));
    }) as unknown as typeof fetch;
    await searchShopifyCatalog(
      { query: "jumper", region: "uk", currency: "GBP", maxPriceMinor: 8000 },
      post,
    );
    expect(JSON.parse(sent).params.arguments.catalog).toMatchObject({
      query: "jumper",
      filters: { ships_to: { country: "GB" }, price: { max: 8800 } },
      context: { address_country: "GB", currency: "GBP" },
    });
  });
});
