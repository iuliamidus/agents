import { describe, expect, it, vi } from "vitest";
import type { ChargeInput } from "./handler.js";
import {
  SPT_PREVIEW_API_VERSION,
  StripePaymentHandler,
  type StripeRawClient,
  stripeHandlerFromEnv,
  testKeyProblem,
} from "./stripe.js";

// A recording stub for the one Stripe method the handler uses. No key, no
// network — same discipline as the LiveSources seam.
function stubClient(respond: (params: Record<string, unknown>) => unknown): {
  client: StripeRawClient;
  calls: Array<{
    method: string;
    path: string;
    params?: Record<string, unknown>;
    options?: unknown;
  }>;
} {
  const calls: Array<{
    method: string;
    path: string;
    params?: Record<string, unknown>;
    options?: unknown;
  }> = [];
  const client: StripeRawClient = {
    async rawRequest(method, path, params, options) {
      calls.push({ method, path, params, options });
      return respond(params ?? {});
    },
  };
  return { client, calls };
}

const stripeError = (type: string) => Object.assign(new Error(type), { type });

const input: ChargeInput = {
  amount_minor: 4200,
  currency: "USD",
  token: "spt_test_123",
  session_id: "cs_abc",
};

describe("StripePaymentHandler", () => {
  it("creates and confirms a PaymentIntent carrying the SPT", async () => {
    const { client, calls } = stubClient(() => ({ id: "pi_123", status: "succeeded" }));
    const result = await new StripePaymentHandler(client).charge(input);

    expect(result).toEqual({ ok: true, payment_id: "pi_123" });
    expect(calls).toHaveLength(1);

    const call = calls[0];
    expect(call?.method).toBe("POST");
    expect(call?.path).toBe("/v1/payment_intents");
    expect(call?.params).toMatchObject({
      amount: 4200,
      // Stripe wants a lowercase ISO code; our catalog stores uppercase.
      currency: "usd",
      confirm: true,
      payment_method_data: { shared_payment_granted_token: "spt_test_123" },
      metadata: { checkout_session_id: "cs_abc" },
    });
  });

  it("pins the SPT preview API version and an idempotency key per session", async () => {
    const { client, calls } = stubClient(() => ({ id: "pi_1", status: "succeeded" }));
    await new StripePaymentHandler(client).charge(input);

    expect(calls[0]?.options).toEqual({
      apiVersion: SPT_PREVIEW_API_VERSION,
      idempotencyKey: "openhouse_charge_cs_abc",
    });
  });

  it("reuses one idempotency key across retries of the same session", async () => {
    const { client, calls } = stubClient(() => ({ id: "pi_1", status: "succeeded" }));
    const handler = new StripePaymentHandler(client);
    await handler.charge(input);
    await handler.charge(input);

    const keys = calls.map((c) => (c.options as { idempotencyKey: string }).idempotencyKey);
    expect(new Set(keys).size).toBe(1);
  });

  it("rejects a malformed token before making an API call", async () => {
    const { client, calls } = stubClient(() => ({ id: "pi_1", status: "succeeded" }));
    const result = await new StripePaymentHandler(client).charge({ ...input, token: "tok_visa" });

    expect(result).toEqual({ ok: false, error: "invalid shared payment token" });
    expect(calls).toHaveLength(0);
  });

  it("rejects a non-positive amount before making an API call", async () => {
    const { client, calls } = stubClient(() => ({ id: "pi_1", status: "succeeded" }));
    const result = await new StripePaymentHandler(client).charge({ ...input, amount_minor: 0 });

    expect(result).toEqual({ ok: false, error: "amount must be positive" });
    expect(calls).toHaveLength(0);
  });

  it("treats any non-succeeded PaymentIntent as a decline", async () => {
    const { client } = stubClient(() => ({ id: "pi_1", status: "requires_action" }));
    const result = await new StripePaymentHandler(client).charge(input);

    expect(result).toEqual({ ok: false, error: "payment intent status: requires_action" });
  });

  it("surfaces the decline message when Stripe supplies one", async () => {
    const { client } = stubClient(() => ({
      id: "pi_1",
      status: "requires_payment_method",
      last_payment_error: { code: "card_declined", message: "Your card was declined." },
    }));
    const result = await new StripePaymentHandler(client).charge(input);

    expect(result).toEqual({ ok: false, error: "Your card was declined." });
  });

  // A lost answer is not a "no": the card may have been charged. Only errors that
  // Stripe defines as "nothing happened" count as a decline.
  it.each([
    ["the connection dropped", () => Promise.reject(stripeError("StripeConnectionError"))],
    ["Stripe had a fault", () => Promise.reject(stripeError("StripeAPIError"))],
    ["something else broke", () => Promise.reject(new Error("boom"))],
    ["the reply made no sense", () => Promise.resolve({ hello: 1 })],
    ["the bank is still deciding", () => Promise.resolve({ id: "pi_1", status: "processing" })],
  ])("says it doesn't know when %s", async (_, rawRequest) => {
    const result = await new StripePaymentHandler({ rawRequest }).charge(input);
    expect(result).toMatchObject({ ok: false, uncertain: true });
  });

  it("is sure that nothing was charged when the card was declined", async () => {
    const rawRequest = () => Promise.reject(stripeError("StripeCardError"));
    const result = await new StripePaymentHandler({ rawRequest }).charge(input);
    expect(result).toEqual({ ok: false, error: "StripeCardError" });
  });

  // An SPT breach (over max_amount, expired, revoked, granted to another
  // seller) is enforced by Stripe and arrives as a thrown error, not a status.
  it("surfaces a thrown Stripe error as a failed result, not an exception", async () => {
    const client: StripeRawClient = {
      async rawRequest() {
        throw Object.assign(new Error("Amount exceeds the shared payment token's max_amount."), {
          type: "StripeInvalidRequestError",
        });
      },
    };
    const result = await new StripePaymentHandler(client).charge(input);

    expect(result).toEqual({
      ok: false,
      error: "Amount exceeds the shared payment token's max_amount.",
    });
  });

  it("does not complete the order when Stripe returns something unrecognizable", async () => {
    const { client } = stubClient(() => ({ unexpected: true }));
    const result = await new StripePaymentHandler(client).charge(input);

    expect(result).toEqual({
      ok: false,
      error: "unrecognized PaymentIntent response from Stripe",
      uncertain: true,
    });
  });
});

describe("stripeHandlerFromEnv", () => {
  it("returns null with no key configured, so the fake handler stays the default", () => {
    expect(stripeHandlerFromEnv({} as NodeJS.ProcessEnv)).toBeNull();
  });

  it("builds a handler from a test secret key", () => {
    const handler = stripeHandlerFromEnv({
      STRIPE_SECRET_KEY: "sk_test_abcdefghijklmnopqrstuvwx",
    } as NodeJS.ProcessEnv);
    expect(handler?.id).toBe("stripe");
  });

  it("accepts a restricted test key", () => {
    const handler = stripeHandlerFromEnv({
      STRIPE_SECRET_KEY: "rk_test_abcdefghijklmnopqrstuvwx",
    } as NodeJS.ProcessEnv);
    expect(handler?.id).toBe("stripe");
  });

  // CLAUDE.md rule 5. A live key must stop the process, not degrade quietly.
  it("refuses a live key", () => {
    expect(() =>
      stripeHandlerFromEnv({ STRIPE_SECRET_KEY: "sk_live_abcdefghijklmnop" } as NodeJS.ProcessEnv),
    ).toThrow(/test-mode only/);
  });

  // Copying .env.example without editing it is the likeliest first-run mistake.
  // It means "not configured yet", so fall back rather than fail.
  it("falls back to the fake handler when the key is the unedited placeholder", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const handler = stripeHandlerFromEnv({ STRIPE_SECRET_KEY: "sk_test_..." } as NodeJS.ProcessEnv);

    expect(handler).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("placeholder"));
    warn.mockRestore();
  });
});

describe("testKeyProblem", () => {
  it("names the placeholder rather than letting Stripe return a confusing 401", () => {
    expect(testKeyProblem("sk_test_...")).toMatch(/placeholder/);
  });

  it("flags a truncated or empty-ish key as a placeholder", () => {
    expect(testKeyProblem("sk_test_")).toMatch(/placeholder/);
  });

  it("flags a live key", () => {
    expect(testKeyProblem("sk_live_abcdefghijklmnop")).toMatch(/test-mode only/);
  });

  it("passes a well-formed test key", () => {
    expect(testKeyProblem("sk_test_abcdefghijklmnopqrstuvwx")).toBeNull();
  });

  // The publishable key is the other easy paste error.
  it("flags a publishable key", () => {
    expect(testKeyProblem("pk_test_abcdefghijklmnopqrstuvwx")).toMatch(/test-mode only/);
  });
});
