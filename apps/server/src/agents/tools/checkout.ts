// The Treasurer's tools: the payment-touching surface.
//
// The Guardian is asked before a session opens, and its permission is used up when
// the session is paid (guard.ts). What it allowed arrives as `ctx.state.permit`,
// and that is the only amount these handlers will pay.

import { z } from "zod/v4";
import { completeCheckoutSession, createCheckoutSession } from "../../acp/service.js";
import type { PaymentHandler } from "../../payments/handler.js";
import { NothingSpent, type PaymentTool } from "../guard.js";
import type { TokenSource } from "../tokens.js";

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

export function checkoutTools(payments: PaymentHandler, tokens: TokenSource): PaymentTool[] {
  const create: PaymentTool<z.infer<typeof CreateInput>, unknown> = {
    name: "create_checkout_session",
    description:
      "Open a checkout session for the chosen quote. Returns the session id, its status and the quoted totals.",
    inputSchema: CreateInput,
    asksFor: (input) => input,
    finishes: false,
    precheck(_, { state }) {
      if (state.ending) throw new Error("refused: this run has already paid for its item");
      if (state.checkout) throw new Error("refused: a checkout session is already open");
    },
    async handler(input, ctx) {
      const { chosen, permit } = ctx.state;
      if (!chosen || !permit) throw new Error("refused: nothing has been approved");

      // By id only. The merchant prices it from the event log, where the Guardian
      // has just recorded today's price.
      const result = createCheckoutSession(ctx.db, {
        items: [{ id: permit.quote_id, quantity: permit.quantity }],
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
      if (
        amount.amount_minor !== permit.amount.amount_minor ||
        amount.currency !== permit.amount.currency
      ) {
        throw new Error("refused: the merchant's total is not the amount that was approved");
      }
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

  const complete: PaymentTool<z.infer<typeof CompleteInput>, unknown> = {
    name: "complete_checkout_session",
    description: "Pay for an open checkout session and confirm the order.",
    inputSchema: CompleteInput,
    asksFor: null,
    finishes: true,
    precheck(input, { state }) {
      if (input.checkout_session_id !== state.checkout?.sessionId) {
        throw new Error(`refused: ${input.checkout_session_id} was not opened by this run`);
      }
    },
    async handler(input, ctx) {
      const { checkout, permit } = ctx.state;
      if (!checkout || !permit) throw new NothingSpent("refused: nothing has been approved");

      // Limited to the approved amount. If the session's total were ever higher,
      // Stripe would refuse the charge without having to trust any of our code.
      const token = await tokens
        .mint({
          maxAmountMinor: permit.amount.amount_minor,
          currency: permit.amount.currency,
          runId: ctx.state.runId,
        })
        .catch((err: unknown) => {
          throw new NothingSpent(err instanceof Error ? err.message : String(err));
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
        const why = `payment failed: ${JSON.stringify(body)}`;
        // 5xx is "we never heard back". Anything else is a definite no.
        throw result.status >= 500 ? new Error(why) : new NothingSpent(why);
      }

      const { sessionId, ...purchase } = checkout;
      ctx.state.ending = {
        outcome: "purchased",
        paymentId: result.payment_id,
        rail: "acp",
        ...purchase,
      };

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

  return [create as PaymentTool, complete as PaymentTool];
}
