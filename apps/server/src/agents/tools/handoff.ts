// The Treasurer's only tool in a `human` run. It ends in a link, and there is
// deliberately nothing here, or anywhere, that could pay a real shop.

import { z } from "zod/v4";
import type { Tool } from "../types.js";

// No quantity: the shop's link is for one, and a number we recorded but the link
// ignored would be a false entry in the trail.
const HandOffInput = z.object({ quote_id: z.string() });

export function handOffTools(): Tool[] {
  const handOff: Tool<z.infer<typeof HandOffInput>, unknown> = {
    name: "hand_off_checkout",
    description:
      "Give the shopper the shop's own checkout link for the chosen quote, quantity one. They review it and pay there themselves. This finishes the job.",
    inputSchema: HandOffInput,
    async handler(input, ctx) {
      const chosen = ctx.state.chosen;
      if (!chosen || input.quote_id !== chosen.quote_id) {
        throw new Error(`refused: ${input.quote_id} is not the quote that was decided on`);
      }
      if (ctx.state.ending) throw new Error("refused: this run has already been handed over");
      const url = chosen.checkout_url ?? chosen.product_url;
      if (!url) throw new Error("the quote has no link to hand over");

      const ending = { quoteId: chosen.quote_id, quantity: 1, amount: chosen.price };
      ctx.state.ending = { outcome: "handed_off", ...ending };
      await ctx.emit({
        actor: "treasurer",
        type: "treasurer.checkout_handed_off",
        payload: {
          quote_id: chosen.quote_id,
          quantity: 1,
          merchant: chosen.merchant,
          amount: chosen.price,
          url,
          url_kind: chosen.checkout_url ? "checkout" : "product_page",
        },
      });
      return { handed_over: true };
    },
  };
  return [handOff as Tool];
}
