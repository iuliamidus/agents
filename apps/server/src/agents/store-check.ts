// Before anyone pays: does the shop itself agree with the quote?
//
// The first live run bought at £42.00 what the shop sells for €48.99. The
// catalogue had converted the price and nothing in its reply said so. Our own
// code never converts, but that is no help if the source does.
//
// A Shopify shop is asked directly, saying which country the shopper is in. Other
// shops have their page read. That can't say where the shopper is, so a shop may
// show it a price meant for somewhere else.
//
// No model is involved. This is a comparison, and it runs whatever the
// Treasurer decides to do next.

import type { Event, Money, Quote, Region } from "@openhouse/schema";
import type { LiveSources } from "../sources/index.js";
import type { AgentContext } from "./types.js";

export type StoreCheck = Pick<
  Extract<Event, { type: "treasurer.store_checked" }>["payload"],
  "store_price" | "result" | "detail" | "variant"
>;

export function compareWithStore(
  quote: Quote,
  onPage: Array<{ price: Money }>,
  who = "the shop's page",
  variant: string | null = null,
): StoreCheck {
  const unknown = (detail: string): StoreCheck => ({
    variant,
    store_price: null,
    result: "unknown",
    detail,
  });
  const first = onPage[0];
  if (!first) return unknown(`${who} gives no single price we can read`);

  // Several prices and no way to tell which is ours. If they are all in another
  // currency, that much is still certain.
  const only = onPage.length === 1 ? first : null;
  const currencies = [...new Set(onPage.map((l) => l.price.currency))];
  if (!currencies.includes(quote.price.currency)) {
    return {
      variant,
      store_price: only?.price ?? null,
      result: "currency_differs",
      detail: `${who} prices this in ${currencies.join(" and ")}, not ${quote.price.currency}`,
    };
  }
  if (!only) return unknown(`${who} lists several prices and doesn't say which is ours`);

  return only.price.amount_minor === quote.price.amount_minor
    ? { variant, store_price: only.price, result: "match", detail: `${who} shows the same price` }
    : {
        variant,
        store_price: only.price,
        result: "price_differs",
        detail: `${who} shows a different price`,
      };
}

export async function checkStore(
  ctx: AgentContext,
  sources: LiveSources,
  region: Region,
): Promise<void> {
  const quote = ctx.state.chosen;
  if (!quote) throw new Error("store check ran before a decision was made");

  let check: StoreCheck;
  if (quote.source === "web") {
    check = {
      variant: null,
      store_price: quote.price,
      result: "match",
      detail: "the quote was read from the shop's own page",
    };
  } else if (!quote.product_url) {
    check = {
      variant: null,
      store_price: null,
      result: "unknown",
      detail: "the quote has no page to check",
    };
  } else {
    try {
      const answer = await sources.askShop(quote, region);
      check = answer
        ? compareWithStore(quote, answer.offers, "the shop", answer.variant)
        : compareWithStore(quote, await sources.readPage(quote.product_url));
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      check = {
        variant: null,
        store_price: null,
        result: "unknown",
        detail: `the shop could not be asked: ${reason}`,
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
