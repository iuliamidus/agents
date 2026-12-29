// The Treasurer's only tool in a `human` run. It ends in a link, and there is
// deliberately nothing here, or anywhere, that could pay a real shop.

import type { Quote } from "@openhouse/schema";
import { z } from "zod/v4";
import { NothingSpent, type PaymentTool } from "../guard.js";

// No quantity: the shop's link is for one, and a number we recorded but the link
// ignored would be a false entry in the trail.
const HandOffInput = z.object({ quote_id: z.string() });

const linkOf = (quote: Quote | null) => quote?.checkout_url ?? quote?.product_url ?? null;

export function handOffTools(): PaymentTool[] {
  const handOff: PaymentTool<z.infer<typeof HandOffInput>, unknown> = {
    name: "hand_off_checkout",
    description:
      "Give the shopper the shop's own checkout link for the chosen quote, quantity one. They review it and pay there themselves. This finishes the job.",
    inputSchema: HandOffInput,
    asksFor: ({ quote_id }) => ({ quote_id, quantity: 1 }),
    finishes: true,
    precheck(_, { state }) {
      if (state.ending) throw new Error("refused: this run has already been handed over");
      if (!linkOf(state.chosen)) throw new Error("the quote has no link to hand over");
    },
    async handler(_, ctx) {
      const { chosen, permit } = ctx.state;
      const url = linkOf(chosen);
      if (!chosen || !permit || !url) throw new NothingSpent("refused: nothing has been approved");

      // Today's price, as the Guardian just saw it, not the one Scout found.
      const { amount } = permit;
      ctx.state.ending = {
        outcome: "handed_off",
        quoteId: chosen.quote_id,
        quantity: 1,
        amount,
      };
      await ctx.emit({
        actor: "treasurer",
        type: "treasurer.checkout_handed_off",
        payload: {
          quote_id: chosen.quote_id,
          quantity: 1,
          merchant: chosen.merchant,
          amount,
          url,
          url_kind: chosen.checkout_url ? "checkout" : "product_page",
        },
      });
      return { handed_over: true };
    },
  };
  return [handOff as PaymentTool];
}
