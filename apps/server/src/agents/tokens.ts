// Minting the buyer's payment token.
//
// In ACP the *agent platform* mints a Shared Payment Token and hands it to the
// merchant; the merchant charges it. This repo plays both sides, so this module
// is the buyer half — deliberately separate from payments/, which is the
// merchant half that receives the token.
//
// The token is scoped to the amount the Analyst decided on, and that is the
// point rather than an implementation detail. Stripe enforces an SPT's
// `max_amount` itself, so a Treasurer that tries to buy two of something — as
// W7's injected listing will attempt — is refused by the rail, using a ceiling
// the merchant cannot raise and the agent never sees. The Guardian will refuse
// the same action a layer above for policy reasons; that both hold
// independently is the whole defence-in-depth claim.

import Stripe from "stripe";
import { SPT_PREVIEW_API_VERSION } from "../payments/stripe.js";

export interface TokenRequest {
  /** The ceiling the token may be charged up to, in minor units. */
  maxAmountMinor: number;
  currency: string;
  runId: string;
}

export interface TokenSource {
  readonly id: string;
  mint(req: TokenRequest): Promise<string>;
}

// Stand-in for local runs with no Stripe key. FakePaymentHandler accepts any
// well-formed `spt_…`, so a fresh clone completes a purchase with no secrets.
export class FakeTokenSource implements TokenSource {
  readonly id = "fake";
  async mint(req: TokenRequest): Promise<string> {
    return `spt_openhouse_${req.runId}`;
  }
}

// Real test-mode SPTs via Stripe's test helper, which stands in for the agent
// platform that would grant one in production.
export class StripeTestTokenSource implements TokenSource {
  readonly id = "stripe-test";
  constructor(private readonly stripe: Stripe) {}

  async mint(req: TokenRequest): Promise<string> {
    const granted = (await this.stripe.rawRequest(
      "POST",
      "/v1/test_helpers/shared_payment/granted_tokens",
      {
        payment_method: "pm_card_visa",
        usage_limits: {
          currency: req.currency.toLowerCase(),
          max_amount: req.maxAmountMinor,
          // Short-lived on purpose: a token that outlives the run it was minted
          // for is a credential lying around.
          expires_at: Math.floor(Date.now() / 1000) + 900,
        },
      },
      { apiVersion: SPT_PREVIEW_API_VERSION },
    )) as { id?: string };

    if (!granted.id) {
      throw new Error(`shared payment token was not granted: ${JSON.stringify(granted)}`);
    }
    return granted.id;
  }
}

export function tokenSourceFromEnv(env: NodeJS.ProcessEnv = process.env): TokenSource {
  const key = env.STRIPE_SECRET_KEY;
  if (!key || !/^(sk|rk)_test_/.test(key) || key.includes("...")) return new FakeTokenSource();
  return new StripeTestTokenSource(new Stripe(key));
}
