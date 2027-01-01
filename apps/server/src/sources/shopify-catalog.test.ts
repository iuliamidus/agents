import { describe, expect, it } from "vitest";
import {
  askShopifyShop,
  lookUpShopifyVariant,
  parseCatalogReply,
  searchShopifyCatalog,
} from "./shopify-catalog.js";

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

  it("keeps the picture of that variant, or the product's if it has none", () => {
    const image = (url: string) => [
      { type: "video", url: "https://cdn.example/v.mp4" },
      { type: "image", url },
    ];
    const body = reply({ ...variant, media: image("https://cdn.example/red.jpg") }, variant, {
      ...variant,
      media: image("http://cdn.example/unsafe.jpg"),
    });
    Object.assign(body.result.structuredContent.products[0] ?? {}, {
      media: image("https://cdn.example/any.jpg"),
    });
    expect(parseCatalogReply(body, AT).map((l) => l.image_url)).toEqual([
      "https://cdn.example/red.jpg",
      "https://cdn.example/any.jpg",
      null,
    ]);
    // Odd pictures cost the picture, never the product.
    expect(parseCatalogReply(reply({ ...variant, media: "none" }), AT)).toHaveLength(1);
  });

  it.each([
    [["new"], "new"],
    [["secondhand"], "secondhand"],
    [["new", "secondhand"], null],
    [["refurbished"], null],
    [[], null],
    ["new", null],
    [undefined, null],
  ])("reads the condition %j as %s", (condition, expected) => {
    const [found] = parseCatalogReply(reply({ ...variant, condition }), AT);
    expect(found?.condition).toBe(expected);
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
      { query: "jumper", region: "uk", currency: "GBP", maxPriceMinor: 8000, condition: "new" },
      post,
    );
    expect(JSON.parse(sent).params.arguments.catalog).toMatchObject({
      query: "jumper",
      filters: { ships_to: { country: "GB" }, price: { max: 8800 }, condition: ["new"] },
      context: { address_country: "GB", currency: "GBP" },
    });
  });
});

describe("shops in the shopper's own country", () => {
  const V = (n: number, currency = "GBP") => ({
    ...variant,
    id: `v${n}`,
    price: { amount: 100, currency },
  });
  const search = async (home: unknown[], anywhere: unknown[]) => {
    const asked: unknown[] = [];
    const post = (async (_url: string, init: RequestInit) => {
      const { filters } = JSON.parse(String(init.body)).params.arguments.catalog;
      // Nobody asked for new or second-hand, so the search mustn't either.
      expect(filters).not.toHaveProperty("condition");
      asked.push(filters.ships_from ?? "anywhere");
      return Response.json(reply(...(filters.ships_from ? home : anywhere)));
    }) as unknown as typeof fetch;
    const q = {
      query: "pot",
      region: "uk" as const,
      currency: "GBP",
      maxPriceMinor: null,
      condition: null,
    };
    const found = await searchShopifyCatalog(q, post);
    return { asked, found: found.map((l) => [l.variant_ref, l.ships_from_home]) };
  };

  it("are the only ones asked for when there are enough", async () => {
    const { asked, found } = await search([V(1), V(2), V(3)], [V(9)]);
    expect(asked).toEqual([[{ country: "GB" }]]);
    expect(found).toEqual([
      ["v1", true],
      ["v2", true],
      ["v3", true],
    ]);
  });

  it("come first when there are few, and the others are marked as abroad", async () => {
    const { asked, found } = await search([V(1), V(2, "USD")], [V(1), V(9)]);
    expect(asked).toEqual([[{ country: "GB" }], "anywhere"]);
    expect(found).toEqual([
      ["v1", true],
      ["v2", true],
      ["v9", false],
    ]);
  });
});

describe("asking the shop itself", () => {
  const asking = async (status: number, ...variants: unknown[]) => {
    const sent: Array<{ url: string; body: unknown }> = [];
    const answer = await askShopifyShop(
      {
        url: "https://www.knitwear.example/products/merino?variant=1",
        id: variant.id,
        region: "uk",
      },
      async (url, body) => {
        sent.push({ url, body });
        return { status, text: JSON.stringify(reply(...variants)) };
      },
    ).catch((err: Error) => err.message);
    return { sent, answer };
  };

  it("says which country the shopper is in, and never which currency to answer in", async () => {
    const { sent, answer } = await asking(200, {
      id: variant.id,
      title: "4 cup",
      price: variant.price,
    });
    expect(answer).toEqual({
      offers: [{ price: { amount_minor: 5940, currency: "GBP" } }],
      variant: "4 cup",
    });
    expect(sent[0]?.url).toBe("https://www.knitwear.example/api/ucp/mcp");
    expect(sent[0]?.body).toMatchObject({
      params: { arguments: { catalog: { ids: [variant.id], context: { address_country: "GB" } } } },
    });
    // Asked for pounds, a source may convert and not say so. Then this check would
    // only be agreeing with itself.
    expect(JSON.stringify(sent[0]?.body)).not.toContain("currency");
  });

  it("only takes the answer for that exact variant", async () => {
    expect(
      (
        await asking(200, {
          id: "gid://shopify/ProductVariant/2",
          title: "6 cup",
          price: variant.price,
        })
      ).answer,
    ).toEqual({ offers: [], variant: null });
  });

  it("doesn't repeat Shopify's placeholder as if it were a size", async () => {
    expect(
      (await asking(200, { id: variant.id, title: "Default Title", price: variant.price })).answer,
    ).toMatchObject({ variant: null });
  });

  it("has nothing to ask at a shop that isn't on Shopify", async () => {
    expect((await asking(404)).answer).toBeNull();
  });

  it("takes a refusal as final", async () => {
    expect((await asking(429)).answer).toMatch(/answered 429/);
  });
});

describe("looking one variant up again", () => {
  const ID = variant.id;
  const answering = (...replies: Array<() => Response>) => {
    const sent: string[] = [];
    const post = (async (_url: string, init: RequestInit) => {
      sent.push(String(init.body));
      return replies[Math.min(sent.length, replies.length) - 1]?.();
    }) as unknown as typeof fetch;
    return { post, sent };
  };
  const lookUp = (post: typeof fetch) =>
    lookUpShopifyVariant({ id: ID, region: "uk", currency: "GBP" }, post);
  const ok =
    (...variants: unknown[]) =>
    () =>
      Response.json(reply(...variants));
  const busy = (after: string) => () =>
    new Response("{}", { status: 429, headers: { "retry-after": after } });

  // A size next to it may cost something else.
  it("takes the price of that variant, not of another in the same reply", async () => {
    const sibling = {
      ...variant,
      id: "gid://shopify/ProductVariant/2",
      price: { amount: 1, currency: "GBP" },
    };
    const { post, sent } = answering(ok(sibling, variant));
    expect((await lookUp(post))?.price).toEqual({ amount_minor: 5940, currency: "GBP" });
    expect(JSON.parse(sent[0] ?? "").params).toMatchObject({
      name: "lookup_catalog",
      arguments: {
        catalog: {
          ids: [ID],
          // Otherwise a sold-out item is reported as one that never existed.
          filters: { available: false },
          context: { address_country: "GB", currency: "GBP" },
        },
      },
    });
  });

  it("has no answer when only other variants come back", async () => {
    const { post } = answering(ok({ ...variant, id: "gid://shopify/ProductVariant/2" }));
    expect(await lookUp(post)).toBeNull();
  });

  // Seen live: Shopify turns away a lookup that comes right after a search.
  it("asks once more when told it was too quick, and only once", async () => {
    const once = answering(busy("0"), ok(variant));
    expect((await lookUp(once.post))?.price.amount_minor).toBe(5940);
    const always = answering(busy("0"));
    await expect(lookUp(always.post)).rejects.toThrow(/429/);
    expect(always.sent).toHaveLength(2);
  });

  it("doesn't sit out a long wait", async () => {
    const { post, sent } = answering(busy("60"));
    await expect(lookUp(post)).rejects.toThrow(/429/);
    expect(sent).toHaveLength(1);
  });
});
