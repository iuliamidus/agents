// Node version gate. Must precede every other import: better-sqlite3 fails at
// import time on the wrong Node ABI, with a message that does not name the fix.
import "../preflight.js";

// Manual end-to-end check of the real Stripe rail. Not part of `pnpm test` —
// it needs a Stripe test key and hits the network. Run it once after wiring a
// key, and again whenever the SPT preview API moves under us.
//
//   pnpm --filter @openhouse/server verify:stripe
//
// What it proves, in order:
//   1. we can mint a test SPT with agent-set usage limits (the agent's side)
//   2. a checkout session over our ACP endpoints completes against a real
//      PaymentIntent (the happy path)
//   3. a charge above the SPT's max_amount is refused by *Stripe*, not by us
//      (the point: the rail enforces the human's ceiling independently)
//
// Step 3 is the interesting one. It is the same defence-in-depth claim the
// Guardian makes at the decision layer, demonstrated one layer down.

import Stripe from "stripe";
import { createApp } from "../app.js";
import { createDb } from "../db.js";
import { products } from "../db/schema.js";
import { SPT_PREVIEW_API_VERSION, StripePaymentHandler, testKeyProblem } from "./stripe.js";

const key = process.env.STRIPE_SECRET_KEY;
if (!key) {
  console.error(
    "STRIPE_SECRET_KEY is not set.\n" +
      "  cp .env.example .env   # then paste your test key from\n" +
      "  https://dashboard.stripe.com/test/apikeys",
  );
  process.exit(1);
}
const keyProblem = testKeyProblem(key);
if (keyProblem) {
  console.error(keyProblem);
  process.exit(1);
}

const stripe = new Stripe(key);

// Ask Stripe's test helper to grant us an SPT, standing in for the agent that
// would normally mint one. `max_amount` is the ceiling the buyer agreed to.
async function mintTestSpt(maxAmountMinor: number, currency: string): Promise<string> {
  let granted: { id?: string };
  try {
    granted = (await stripe.rawRequest(
      "POST",
      "/v1/test_helpers/shared_payment/granted_tokens",
      {
        payment_method: "pm_card_visa",
        usage_limits: {
          currency: currency.toLowerCase(),
          max_amount: maxAmountMinor,
          expires_at: Math.floor(Date.now() / 1000) + 3600,
        },
      },
      { apiVersion: SPT_PREVIEW_API_VERSION },
    )) as { id?: string };
  } catch (err) {
    // The one setup step that isn't a key: SPTs are granted to a Stripe
    // *profile*, not an account. Say so plainly instead of leaking a raw 400.
    const message = err instanceof Error ? err.message : String(err);
    if (/profile|not enabled|permission|preview|unrecognized/i.test(message)) {
      console.error(
        [
          `Stripe refused to mint a test SPT: ${message}`,
          "",
          "Most likely cause: this account has no Stripe profile. SPTs are granted",
          "to a profile, not to an account. Create one (test mode is fine, no",
          "account activation or bank account needed):",
          "  https://dashboard.stripe.com/profiles",
          "",
          "You do NOT need Agentic Commerce Suite onboarding, a catalog feed, or",
          "tax configuration — this project runs its own ACP merchant endpoints",
          "and uses Stripe purely as the processor.",
        ].join("\n"),
      );
      process.exit(1);
    }
    throw err;
  }

  if (!granted.id) throw new Error(`test helper returned no token id: ${JSON.stringify(granted)}`);
  return granted.id;
}

// The ACP `complete` body, built in one place so this script can't drift from
// what the endpoint's Zod schema actually requires: `instrument.type` and the
// `credential.type: "spt"` discriminator are both mandatory.
function paymentData(token: string) {
  return { instrument: { type: "card", credential: { type: "spt", token } } };
}

async function main(): Promise<void> {
  const db = createDb();
  const app = createApp({ db, payments: new StripePaymentHandler(stripe) });

  const product = db.select().from(products).limit(1).get();
  if (!product) {
    console.error("Catalog is empty. Run `pnpm --filter @openhouse/server ingest` first.");
    process.exit(1);
  }
  const amount = product.priceAmountMinor;
  const currency = product.priceCurrency;
  console.log(`product: ${product.title} — ${amount} ${currency} (${product.id})`);

  // --- 1 & 2: happy path, SPT ceiling set exactly at the cart total ----------
  const okToken = await mintTestSpt(amount, currency);
  console.log(`minted SPT within budget: ${okToken}`);

  const created = await app.request("/checkout_sessions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ items: [{ id: product.id, quantity: 1 }] }),
  });
  const session = (await created.json()) as { id: string; status: string };
  console.log(`session ${session.id} → ${created.status} ${session.status}`);

  const completed = await app.request(`/checkout_sessions/${session.id}/complete`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      payment_data: paymentData(okToken),
    }),
  });
  const completedBody = (await completed.json()) as Record<string, unknown>;
  console.log(`complete → ${completed.status}`, JSON.stringify(completedBody, null, 2));

  if (completed.status !== 200) {
    console.error("\nFAIL: happy path did not complete.");
    process.exit(1);
  }

  // --- 3: the same cart against an SPT scoped below the total ---------------
  // Nothing in our code checks this. If it is refused, Stripe refused it.
  const tightToken = await mintTestSpt(Math.max(1, Math.floor(amount / 2)), currency);
  console.log(`\nminted SPT below cart total: ${tightToken}`);

  const created2 = await app.request("/checkout_sessions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ items: [{ id: product.id, quantity: 1 }] }),
  });
  const session2 = (await created2.json()) as { id: string };

  const refused = await app.request(`/checkout_sessions/${session2.id}/complete`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      payment_data: paymentData(tightToken),
    }),
  });
  const refusedBody = (await refused.json()) as Record<string, unknown>;
  console.log(`complete → ${refused.status}`, JSON.stringify(refusedBody, null, 2));

  if (refused.status === 200) {
    console.error("\nFAIL: a charge above the SPT's max_amount was accepted.");
    process.exit(1);
  }

  console.log("\nPASS: real PaymentIntent settled, and the SPT ceiling held.");
}

// Report the *shape* of the loaded key, never the key. Enough to tell an
// unedited placeholder from a truncated paste from a genuinely-rejected real
// key — three failures that look identical in Stripe's 401 but have different
// fixes. Deliberately derived from the loaded env var rather than by opening
// .env, which nothing in this repo reads (CLAUDE.md rule 7).
function describeKeyShape(key: string | undefined): string {
  if (!key) return "STRIPE_SECRET_KEY: not set in the loaded environment.";

  const prefix = /^(sk_test_|rk_test_|pk_test_|sk_live_|pk_live_|rk_live_)/.exec(key)?.[1];
  const notes: string[] = [];
  if (key !== key.trim()) notes.push("has leading/trailing whitespace");
  if (/\s/.test(key.trim())) notes.push("contains an internal space or newline");
  if (/^["']|["']$/.test(key)) notes.push("is wrapped in quotes");
  if (key.includes("...")) notes.push("still contains the placeholder '...'");
  // Real Stripe secret keys are ~107 chars; a short one is usually a partial copy.
  if (key.trim().length < 40 && !key.includes("...")) notes.push("looks truncated");

  return [
    "What was actually loaded:",
    `  prefix:  ${prefix ?? "(unrecognized — not a Stripe key format)"}`,
    `  length:  ${key.length} characters (a real secret key is ~107)`,
    `  last 4:  …${key.trim().slice(-4)}`,
    notes.length > 0 ? `  notes:   ${notes.join("; ")}` : "  notes:   none",
    "",
    key.includes("...") || key.trim().length < 40
      ? [
          "This is not a complete key, so the value you edited into .env is not what",
          "got loaded. In order of likelihood:",
          "",
          "  1. STRIPE_SECRET_KEY is exported in your shell. Node's --env-file does",
          "     NOT override an already-set variable, so the shell silently wins.",
          '     Check:  [ -n "$STRIPE_SECRET_KEY" ] && echo "set: ${#STRIPE_SECRET_KEY} chars"',
          "     Fix:    unset STRIPE_SECRET_KEY",
          "  2. A second STRIPE_SECRET_KEY line in .env — the last one wins.",
          "  3. The edit went to .env.example, or the buffer was never saved.",
        ].join("\n")
      : [
          "The key looks well-formed, so Stripe is rejecting a real key: it was likely",
          "rolled, deleted, or belongs to a different account than the dashboard you",
          "are reading.",
        ].join("\n"),
  ].join("\n");
}

// This script is a setup aid as much as a test, so failures print the thing you
// need to do next. A Stripe stack trace is not that.
main().catch((err: unknown) => {
  const type = err && typeof err === "object" && "type" in err ? String(err.type) : "";
  const message = err instanceof Error ? err.message : String(err);

  if (type === "StripeAuthenticationError") {
    console.error(
      [
        `Stripe rejected the API key: ${message}`,
        "",
        describeKeyShape(process.env.STRIPE_SECRET_KEY),
        "",
        "Compare against https://dashboard.stripe.com/test/apikeys — it must be",
        "the *secret* key (sk_test_…), not the publishable one (pk_test_…), and",
        "it must come from the same account and mode you are testing against.",
      ].join("\n"),
    );
  } else if (type === "StripeConnectionError") {
    console.error(`Could not reach Stripe: ${message}`);
  } else {
    console.error(err);
  }
  process.exit(1);
});
