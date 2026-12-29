import type { Quote } from "@openhouse/schema";
import { describe, expect, it } from "vitest";
import { aListing } from "./__fixtures__/listing.js";
import type { Listing } from "./listing.js";
import { sameOnPage } from "./requote.js";

const quote = (over: Partial<Listing> = {}): Quote => ({
  quote_id: "q1",
  ...aListing({ source: "web", title: "Pot", ...over }),
});
const listed = (title: string, minor: number, over: Partial<Listing> = {}) =>
  aListing({ source: "web", title, minor, ...over });

describe("finding the same item on a page read again", () => {
  it("goes by the shop's own code when there is one, even if the title changed", () => {
    const page = [
      listed("Pot, large", 6000, { variant_ref: "L" }),
      listed("Pot, small (sale)", 3000, { variant_ref: "S" }),
    ];
    expect(sameOnPage(quote({ variant_ref: "S" }), page)?.price.amount_minor).toBe(3000);
  });

  it("goes by the title when there is no code", () => {
    expect(sameOnPage(quote(), [listed("Lid", 900), listed("Pot", 4100)])?.price.amount_minor).toBe(
      4100,
    );
  });

  // Better no price than another item's price.
  it.each([
    ["the page now sells something else", [listed("Kettle", 4500)]],
    ["the code is gone", [listed("Pot", 4500, { variant_ref: "XL" })]],
    ["the same item has two prices", [listed("Pot", 4500), listed("Pot", 5500)]],
    ["the page lists nothing", []],
  ])("has no answer when %s", (why, page) => {
    const q = why === "the code is gone" ? quote({ variant_ref: "S" }) : quote();
    expect(sameOnPage(q, page)).toBeNull();
  });

  it("isn't confused by a page that states the same thing twice", () => {
    expect(sameOnPage(quote(), [listed("Pot", 4500), listed("Pot", 4500)])).not.toBeNull();
  });
});
