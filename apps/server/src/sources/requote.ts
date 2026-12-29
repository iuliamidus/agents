// Looking up the price of something we already have a quote for. The Guardian asks
// for this just before each checkout.

import type { FreshPrice, Quote } from "@openhouse/schema";
import type { Listing } from "./listing.js";

/**
 * The quoted item among what its page lists now. A page can start selling
 * something else, so anything short of one clear match is no answer.
 */
export function sameOnPage(quote: Quote, onPage: Listing[]): Listing | null {
  const same = onPage.filter((l) =>
    quote.variant_ref === null
      ? l.variant_ref === null && l.title === quote.title
      : l.variant_ref === quote.variant_ref,
  );
  const first = same[0];
  if (!first) return null;
  // Some pages state one product twice. That is fine only if they agree.
  const agree = same.every(
    (l) =>
      l.price.amount_minor === first.price.amount_minor &&
      l.price.currency === first.price.currency &&
      l.availability === first.availability,
  );
  return agree ? first : null;
}

export function toFreshPrice(found: Listing | null): FreshPrice {
  if (!found) return { status: "unavailable", reason: "the source no longer lists this item" };
  const { price, availability, fetched_at } = found;
  return { status: "fetched", price, availability, fetched_at };
}
