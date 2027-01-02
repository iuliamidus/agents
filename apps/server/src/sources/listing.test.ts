import { QUOTE_DESCRIPTION_MAX } from "@openhouse/schema";
import { describe, expect, it } from "vitest";
import { type Listing, plainText, toListing } from "./listing.js";

const raw: Listing = {
  source: "web",
  product_ref: "https://shop.example/p",
  variant_ref: null,
  title: "Jumper",
  description: "",
  category: null,
  merchant: "shop.example",
  merchant_domain: "shop.example",
  price: { amount_minor: 4000, currency: "GBP" },
  availability: "in_stock",
  product_url: null,
  checkout_url: null,
  image_url: null,
  ships_from_home: null,
  condition: null,
  fetched_at: "2027-01-02T10:00:00.000Z",
};

describe("plainText", () => {
  it.each([
    ["<p>Warm.</p><ul><li>5% wool</li><li>Size 12</li></ul>", "Warm. 5% wool Size 12"],
    ['<span data-mce-fragment="1">Soft</span><!-- note --><br/>knit', "Soft knit"],
    ["<style>.a > b { color: red }</style>Blue", "Blue"],
    ["Marks &amp; Spencer, 5&#39;6&quot;&nbsp;tall", "Marks & Spencer, 5'6\" tall"],
    ["for chests < 90 cm and > 80 cm", "for chests < 90 cm and > 80 cm"],
    ["&amp;lt;", "&lt;"],
  ])("%s", (html, text) => {
    expect(plainText(html)).toBe(text);
  });

  it("is quick even with text built to be slow", () => {
    const started = Date.now();
    for (const s of ["<!--", "<a", "<style"]) plainText(s.repeat(500_000));
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

describe("toListing", () => {
  it("takes the formatting out before cutting, so it doesn't use up the excerpt", () => {
    const padding = `<p class="${"x".repeat(QUOTE_DESCRIPTION_MAX)}">`;
    const listing = toListing({ ...raw, description: `${padding}92% polyester, 5% wool</p>` });
    expect(listing?.description).toBe("92% polyester, 5% wool");
  });

  it("still cuts a very long one", () => {
    const listing = toListing({ ...raw, description: "x".repeat(QUOTE_DESCRIPTION_MAX + 1) });
    expect(listing?.description).toHaveLength(QUOTE_DESCRIPTION_MAX);
  });
});
