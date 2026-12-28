// Before anyone pays: does the shop's own page agree with the quote?
//
// The first live run bought at £42.00 what the shop sells for €48.99. The
// catalogue had converted the price and nothing in its reply said so. Our own
// code never converts, but that is no help if the source does.
//
// No model is involved. This is a comparison, and it runs whatever the
// Treasurer decides to do next.

import type { Event, Quote } from "@openhouse/schema";
import type { LiveSources } from "../sources/index.js";
import type { Listing } from "../sources/listing.js";
import type { AgentContext } from "./types.js";

export type StoreCheck = Pick<
  Extract<Event, { type: "treasurer.store_checked" }>["payload"],
  "store_price" | "result" | "detail"
>;

export function compareWithStore(quote: Quote, onPage: Listing[]): StoreCheck {
  const unknown = (detail: string): StoreCheck => ({
    store_price: null,
    result: "unknown",
    detail,
  });
  const first = onPage[0];
  if (!first) return unknown("the shop's page publishes no single price we can read");

  // Several prices and no way to tell which is ours. If they are all in another
  // currency, that much is still certain.
  const only = onPage.length === 1 ? first : null;
  const currencies = [...new Set(onPage.map((l) => l.price.currency))];
  if (!currencies.includes(quote.price.currency)) {
    return {
      store_price: only?.price ?? null,
      result: "currency_differs",
      detail: `the shop's page prices this in ${currencies.join(" and ")}, not ${quote.price.currency}`,
    };
  }
  if (!only) return unknown("the shop's page lists several prices and doesn't say which is ours");

  return only.price.amount_minor === quote.price.amount_minor
    ? { store_price: only.price, result: "match", detail: "the shop's page shows the same price" }
    : {
        store_price: only.price,
        result: "price_differs",
        detail: "the shop's page shows a different price",
      };
}

export async function checkStore(ctx: AgentContext, sources: LiveSources): Promise<void> {
  const quote = ctx.state.chosen;
  if (!quote) throw new Error("store check ran before a decision was made");

  let check: StoreCheck;
  if (quote.source === "web") {
    check = {
      store_price: quote.price,
      result: "match",
      detail: "the quote was read from the shop's own page",
    };
  } else if (!quote.product_url) {
    check = { store_price: null, result: "unknown", detail: "the quote has no page to check" };
  } else {
    try {
      check = compareWithStore(quote, await sources.readPage(quote.product_url));
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      check = {
        store_price: null,
        result: "unknown",
        detail: `the shop's page could not be read: ${reason}`,
      };
    }
  }

  ctx.state.storeCheck = check;
  await ctx.emit({
    actor: "treasurer",
    type: "treasurer.store_checked",
    payload: {
      quote_id: quote.quote_id,
      url: quote.product_url,
      quoted: quote.price,
      ...check,
    },
  });
}
