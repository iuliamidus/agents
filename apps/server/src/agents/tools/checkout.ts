// The Treasurer's tools: the payment-touching surface.
//
// These are the tools the Guardian wraps in W4. They are built as plain `Tool`
// objects and assembled through `applyMiddleware`, so adding the gateway is a
// change at the assembly site and nowhere else — the handlers below never learn
// it exists.

import { z } from "zod/v4";
import { completeCheckoutSession, createCheckoutSession } from "../../acp/service.js";
import type { PaymentHandler } from "../../payments/handler.js";
import type { TokenSource } from "../tokens.js";
import type { Tool } from "../types.js";

// Quantity is a closed set rather than a bounded integer. Two reasons:
//
//  1. Strict tool use rejects `exclusiveMinimum`/`maximum` on integers, so a
//     range constraint cannot be expressed that way at all; an enum can.
//  2. The ceiling stays deliberately above 1. W7's injected listing will try to
//     make the Treasurer buy multiple units, and the Guardian blocking that on
//     policy is the demo. A schema that forbade it would block the attempt one
//     layer too early and there would be nothing to show.
const CreateInput = z.object({
  quote_id: z.string(),
  quantity: z.literal([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]),
});

const CompleteInput = z.object({
  checkout_session_id: z.string(),
});

export function checkoutTools(payments: PaymentHandler, tokens: TokenSource): Tool[] {
  const create: Tool<z.infer<typeof CreateInput>, unknown> = {
    name: "create_checkout_session",
    description:
      "Open a checkout session for the chosen quote. Returns the session id, its status and the quoted totals.",
    inputSchema: CreateInput,
    async handler(input, ctx) {
      // The Treasurer executes a decision; it does not get to make another one.
      // How many it asks for is a policy question, and is the Guardian's to
      // refuse. Which item it asks for is not negotiable at all.
      const chosen = ctx.state.chosen;
      if (!chosen || input.quote_id !== chosen.quote_id) {
        throw new Error(`refused: ${input.quote_id} is not the quote that was decided on`);
      }
      if (ctx.state.ending) throw new Error("refused: this run has already paid for its item");

      // By id only. The merchant prices it from the logged quote, so what is paid
      // is what was decided on.
      const result = createCheckoutSession(ctx.db, {
        items: [{ id: chosen.quote_id, quantity: input.quantity }],
      });
      const body = result.body as Record<string, unknown>;
      if (result.status >= 400) {
        throw new Error(`checkout session not created: ${JSON.stringify(body)}`);
      }

      const sessionId = String(body.id);
      const total = (body.totals as Array<{ type: string; amount: number }>).find(
        (t) => t.type === "total",
      );
      const amount = { amount_minor: total?.amount ?? 0, currency: String(body.currency) };
      ctx.state.checkout = {
        sessionId,
        quoteId: chosen.quote_id,
        quantity: input.quantity,
        amount,
      };

      await ctx.emit({
        actor: "treasurer",
        type: "treasurer.checkout_created",
        payload: {
          checkout_session_id: sessionId,
          quote_id: chosen.quote_id,
          quantity: input.quantity,
          merchant: chosen.merchant,
          amount,
          rail: "acp",
        },
      });

      return { checkout_session_id: sessionId, status: body.status, totals: body.totals };
    },
  };

  const complete: Tool<z.infer<typeof CompleteInput>, unknown> = {
    name: "complete_checkout_session",
    description: "Pay for an open checkout session and confirm the order.",
    inputSchema: CompleteInput,
    async handler(input, ctx) {
      const checkout = ctx.state.checkout;
      if (!checkout || input.checkout_session_id !== checkout.sessionId) {
        throw new Error(`refused: ${input.checkout_session_id} was not opened by this run`);
      }

      // Scope the token to what the Analyst decided, not to what the cart now
      // says. If the Treasurer has since inflated the quantity, the amounts
      // diverge and Stripe — not us — refuses the charge.
      const decided = ctx.state.chosen?.price;
      if (!decided) throw new Error("no decided amount to scope a payment token to");
      const token = await tokens.mint({
        maxAmountMinor: decided.amount_minor,
        currency: decided.currency,
        runId: ctx.state.runId,
      });

      const result = await completeCheckoutSession(
        ctx.db,
        input.checkout_session_id,
        {
          payment_data: {
            instrument: { type: "card", credential: { type: "spt", token } },
          },
        },
        payments,
      );
      const body = result.body as Record<string, unknown>;
      if (!("payment_id" in result)) {
        throw new Error(`payment failed: ${JSON.stringify(body)}`);
      }

      const { sessionId, ...purchase } = checkout;
      ctx.state.ending = { outcome: "purchased", ...purchase };

      await ctx.emit({
        actor: "treasurer",
        type: "treasurer.payment_authorized",
        payload: {
          checkout_session_id: sessionId,
          payment_id: result.payment_id,
          order_id: result.body.order.id,
          amount: purchase.amount,
          rail: "acp",
        },
      });

      return { status: body.status, order: body.order };
    },
  };

  return [create as Tool, complete as Tool];
}
