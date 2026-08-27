import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { createDb } from "./db.js";
import { stripeHandlerFromEnv } from "./payments/stripe.js";

// Real Stripe when a test key is present, the fake handler otherwise, so a
// fresh clone still runs `pnpm dev` and completes a checkout with no secrets.
// Throws on a live key rather than starting (CLAUDE.md rule 5).
const payments = stripeHandlerFromEnv() ?? undefined;

const app = createApp({ db: createDb(), payments });

const port = Number(process.env.PORT ?? 3001);
serve({ fetch: app.fetch, port }, ({ port }) => {
  console.log(`server listening on http://localhost:${port} (payments: ${payments?.id ?? "fake"})`);
});
