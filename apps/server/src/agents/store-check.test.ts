import { describe, expect, it } from "vitest";
import { aListing } from "../sources/__fixtures__/listing.js";
import type { LiveSources } from "../sources/index.js";
import { checkStore, compareWithStore } from "./store-check.js";
import { type AgentContext, newState } from "./types.js";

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

describe("checkStore", () => {
  const run = async (over: Partial<LiveSources>) => {
    const state = { ...newState("r1", "x"), chosen: quote };
    const pages: string[] = [];
    const sources = {
      askShop: async () => null,
      readPage: async (url: string) => {
        pages.push(url);
        return [aListing({ minor: 4200 })];
      },
      ...over,
    } as unknown as LiveSources;
    await checkStore({ state, emit: async () => {} } as unknown as AgentContext, sources, "uk");
    return { check: state.storeCheck, pages };
  };
  const price = (amount_minor: number, currency = "GBP") => [{ price: { amount_minor, currency } }];

  it("takes the shop's own answer, and keeps its name for the size", async () => {
    const { check, pages } = await run({
      askShop: async () => ({ offers: price(4200), variant: "1 cup (60ml)" }),
    });
    expect(check).toMatchObject({ result: "match", variant: "1 cup (60ml)" });
    expect(pages).toEqual([]);
  });

  it("notices a shop that doesn't sell in the shopper's currency", async () => {
    const { check } = await run({
      askShop: async () => ({ offers: price(3200, "USD"), variant: null }),
    });
    expect(check).toMatchObject({
      result: "currency_differs",
      store_price: price(3200, "USD")[0]?.price,
    });
  });

  it("reads the page only when the shop has nobody to ask", async () => {
    expect((await run({})).pages).toHaveLength(1);
  });

  // Being refused at one door is no reason to try another.
  it("doesn't go to the page after a refusal", async () => {
    const { check, pages } = await run({
      askShop: async () => {
        throw new Error("the shop answered 429");
      },
    });
    expect(check?.result).toBe("unknown");
    expect(pages).toEqual([]);
  });
});
