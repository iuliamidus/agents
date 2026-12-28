import { describe, expect, it } from "vitest";
import { aListing } from "../sources/__fixtures__/listing.js";
import { compareWithStore } from "./store-check.js";

const quote = { quote_id: "q1", ...aListing({ minor: 4200 }) };
const check = (...onPage: Parameters<typeof compareWithStore>[1]) =>
  compareWithStore(quote, onPage).result;
const eur = (minor: number) => aListing({ minor, currency: "EUR" });

describe("compareWithStore", () => {
  it("compares one price with one price", () => {
    expect(check(aListing({ minor: 4200 }))).toBe("match");
    expect(check(aListing({ minor: 4201 }))).toBe("price_differs");
    expect(check(eur(4200))).toBe("currency_differs");
  });

  it("claims nothing when the page is silent or ambiguous", () => {
    expect(check()).toBe("unknown");
    // One of them does match, but we can't tell that it is ours.
    expect(check(aListing({ minor: 4200 }), aListing({ minor: 9900 }))).toBe("unknown");
  });

  it("is still sure of the currency when every variant is foreign", () => {
    expect(compareWithStore(quote, [eur(1), eur(2)])).toMatchObject({
      result: "currency_differs",
      store_price: null,
    });
  });
});
