// The real payment handler: turns an ACP Shared Payment Token into a Stripe
// charge. Docs read before writing this (per CLAUDE.md rule 4):
//   https://docs.stripe.com/agentic-commerce/concepts/shared-payment-tokens?agent-seller=seller
//   https://docs.stripe.com/api/shared-payment/granted-token
//
// The flow the seller implements is exactly one call: create a PaymentIntent
// with `payment_method_data[shared_payment_granted_token]` and `confirm=true`.
// Stripe clones a PaymentMethod off the customer's original instrument, and
// enforces the SPT's own usage limits (currency, max_amount, expiry) — a charge
// above what the agent's human agreed to is declined by Stripe, not by us.
// That is a second, independent ceiling underneath the Guardian's; the whole
// defence-in-depth thesis in one API call.
//
// SPT is still a *preview* API. stripe@22 models neither
// `payment_method_data.shared_payment_granted_token` nor the
// `shared_payment.granted_tokens` resource, so we send it through `rawRequest`
// with the preview API version pinned per request and validate the response
// ourselves, rather than casting through types that don't describe the call.
// Everything else in the project stays on the stable SDK and its default
// version. When SPT reaches GA this file collapses into a typed
// `stripe.paymentIntents.create(...)`.

import Stripe from "stripe";
import { z } from "zod";
import type { ChargeInput, PaymentHandler, PaymentResult } from "./handler.js";

// Pinned deliberately: the preview version that documents the SPT endpoints.
// Only the calls in this file use it.
export const SPT_PREVIEW_API_VERSION = "2026-04-22.preview";

// We assert only the parts of the PaymentIntent we actually branch on. The rest
// of the object is Stripe's business, and over-modelling a preview response is
// how you get a parser that breaks on a field you never read.
const paymentIntentSchema = z.object({
  id: z.string(),
  status: z.string(),
  last_payment_error: z
    .object({ message: z.string().optional(), code: z.string().optional() })
    .nullish(),
});

// The subset of the Stripe client this handler needs. Narrowing it to one
// method is what lets the tests drive the handler without a key, a network, or
// a stubbed-out SDK object.
export interface StripeRawClient {
  rawRequest(
    method: string,
    path: string,
    params?: Record<string, unknown>,
    options?: { apiVersion?: string; idempotencyKey?: string },
  ): Promise<unknown>;
}

export class StripePaymentHandler implements PaymentHandler {
  readonly id = "stripe";

  constructor(private readonly stripe: StripeRawClient) {}

  async charge(input: ChargeInput): Promise<PaymentResult> {
    // Cheap local rejections first, so an obviously malformed request never
    // becomes a billable API call.
    if (!input.token.startsWith("spt_")) {
      return { ok: false, error: "invalid shared payment token" };
    }
    if (input.amount_minor <= 0) {
      return { ok: false, error: "amount must be positive" };
    }

    let raw: unknown;
    try {
      raw = await this.stripe.rawRequest(
        "POST",
        "/v1/payment_intents",
        {
          amount: input.amount_minor,
          currency: input.currency.toLowerCase(),
          confirm: true,
          payment_method_data: { shared_payment_granted_token: input.token },
          // Ties the charge back to the ACP session in the Stripe dashboard —
          // the same provenance discipline the catalog uses.
          metadata: { checkout_session_id: input.session_id },
        },
        {
          apiVersion: SPT_PREVIEW_API_VERSION,
          // A retried `complete` must not charge twice. The ACP session id is
          // the natural idempotency key: one session, at most one charge.
          idempotencyKey: `openhouse_charge_${input.session_id}`,
        },
      );
    } catch (err) {
      // Stripe's own decline for an SPT breach (over max_amount, expired,
      // revoked, wrong seller) arrives as a thrown StripeError, not a status on
      // a returned object. Surface its message; it is audit-trail content.
      const error = stripeErrorMessage(err);
      return nothingCharged(err) ? { ok: false, error } : { ok: false, error, uncertain: true };
    }

    const parsed = paymentIntentSchema.safeParse(raw);
    if (!parsed.success) {
      return {
        ok: false,
        error: "unrecognized PaymentIntent response from Stripe",
        uncertain: true,
      };
    }
    const intent = parsed.data;

    if (intent.status !== "succeeded") {
      // `requires_action` (3DS) is a real ACP status we deliberately do not
      // model yet — see the deviations list in docs/decisions.md. Treat every
      // non-success as a decline rather than silently completing the order.
      const detail =
        intent.last_payment_error?.message ?? `payment intent status: ${intent.status}`;
      return intent.status === "processing"
        ? { ok: false, error: detail, uncertain: true }
        : { ok: false, error: detail };
    }

    return { ok: true, payment_id: intent.id };
  }
}

// Errors where Stripe has turned the request down. A dropped connection or a fault
// on Stripe's side is not one of them, and neither is anything we don't recognise.
const REFUSALS = new Set([
  "StripeCardError",
  "StripeInvalidRequestError",
  "StripeAuthenticationError",
  "StripePermissionError",
  "StripeRateLimitError",
]);
const nothingCharged = (err: unknown) =>
  typeof err === "object" && err !== null && "type" in err && REFUSALS.has(String(err.type));

function stripeErrorMessage(err: unknown): string {
  if (err && typeof err === "object" && "message" in err) {
    const { message } = err as { message?: unknown };
    if (typeof message === "string" && message.length > 0) return message;
  }
  return "payment failed";
}

// `.env.example` ships `sk_test_...` as a placeholder. Copying it to `.env`
// unedited gets you a 401 from Stripe whose message reads like a broken
// integration rather than an unfilled blank, so we name that case ourselves.
export function isPlaceholderKey(key: string): boolean {
  return key.includes("...") || key.trim().length < 20;
}

// Why a test key is unusable, or null if it is fine. Exported so the verify
// script and the server agree on what counts as configured.
export function testKeyProblem(key: string): string | null {
  if (isPlaceholderKey(key)) {
    return "STRIPE_SECRET_KEY is still the placeholder from .env.example. Paste a real test key from https://dashboard.stripe.com/test/apikeys";
  }
  if (!key.startsWith("sk_test_") && !key.startsWith("rk_test_")) {
    return "STRIPE_SECRET_KEY is not a test key. This project is test-mode only (CLAUDE.md rule 5).";
  }
  return null;
}

// Build the real handler from the environment, or return null when no usable
// test key is configured so the caller can fall back to the fake one. A live
// key throws instead: CLAUDE.md rule 5 says this project never moves real
// money, and a rule that is only documented is not a rule.
export function stripeHandlerFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): StripePaymentHandler | null {
  const key = env.STRIPE_SECRET_KEY;
  if (!key) return null;

  // An unedited placeholder means "not configured yet", not "misconfigured" —
  // a fresh clone that copied .env.example should still boot on the fake
  // handler. Say so once rather than failing at the first checkout.
  if (isPlaceholderKey(key)) {
    console.warn(
      "STRIPE_SECRET_KEY is still the .env.example placeholder — using the fake payment handler.",
    );
    return null;
  }

  const problem = testKeyProblem(key);
  if (problem) throw new Error(`${problem} Refusing to start.`);

  return new StripePaymentHandler(new Stripe(key));
}
