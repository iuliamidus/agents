// The payment seam. ACP's `complete` call hands the merchant a Shared Payment
// Token (SPT); the merchant turns it into a real charge. We hide that behind one
// interface so the endpoints never know or care which processor is behind it.
//
// Today: FakePaymentHandler, so a curl can complete a checkout with no secrets.
// Next: a StripePaymentHandler that creates+confirms a PaymentIntent from the SPT
// — same interface, so no endpoint code changes.

export type PaymentResult =
  | { ok: true; payment_id: string }
  // `uncertain` means we never learned the answer, so the money may have moved.
  // Without it, nothing was charged.
  | { ok: false; error: string; uncertain?: true };

export interface ChargeInput {
  amount_minor: number;
  currency: string;
  token: string; // the SPT from payment_data.instrument.credential.token
  session_id: string;
}

export interface PaymentHandler {
  readonly id: string;
  charge(input: ChargeInput): Promise<PaymentResult>;
}

// Stand-in processor. Accepts any well-formed SPT (`spt_…`) and mints a fake
// PaymentIntent id. Rejects anything else so the failure path is exercisable.
export class FakePaymentHandler implements PaymentHandler {
  readonly id = "fake";

  async charge(input: ChargeInput): Promise<PaymentResult> {
    if (!input.token.startsWith("spt_")) {
      return { ok: false, error: "invalid shared payment token" };
    }
    if (input.amount_minor <= 0) {
      return { ok: false, error: "amount must be positive" };
    }
    return { ok: true, payment_id: `pi_fake_${crypto.randomUUID()}` };
  }
}
