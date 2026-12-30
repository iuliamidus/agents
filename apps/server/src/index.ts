// Node version gate. Must precede every other import: better-sqlite3 fails at
// import time on the wrong Node ABI, with a message that does not name the fix.
import "./preflight.js";

// Tracing setup must come first: OpenTelemetry has to install its global
// provider before any traced code is imported, or spans are silently dropped.
import { flushTracing, tracingEnabled } from "./observability/instrumentation.js";

import { serve } from "@hono/node-server";
import { hostFrom, webOriginsFrom } from "./access.js";
import { closeAbandonedRuns } from "./agents/abandoned.js";
import { closeUnansweredRuns, passcodeFrom } from "./agents/answer.js";
import { llmFromEnv } from "./agents/llm.js";
import { createApp } from "./app.js";
import { createDb } from "./db.js";
import { stripeHandlerFromEnv } from "./payments/stripe.js";
import { prefetchPrompts } from "./prompts/index.js";

// Real Stripe when a test key is present, the fake handler otherwise, so a
// fresh clone still runs `pnpm dev` and completes a checkout with no secrets.
// Throws on a live key rather than starting (CLAUDE.md rule 5).
const payments = stripeHandlerFromEnv() ?? undefined;

// Null without a key: unlike tracing there is no degraded mode for an agent
// run, so POST /runs answers 503 with a message naming the missing variable
// rather than failing somewhere deeper.
const llm = llmFromEnv();

const db = createDb();
// Null without a passcode: a run that needs a person then stops instead of asking.
const approverPasscode = passcodeFrom(process.env);
const app = createApp({
  db,
  payments,
  llm,
  approverPasscode,
  webOrigins: webOriginsFrom(process.env),
});

// Now, and every minute after: a run that died just before a restart only counts
// as abandoned once it has been silent for a while.
async function sweep(): Promise<void> {
  try {
    const closed = await closeAbandonedRuns(db);
    if (closed.length > 0) console.warn(`closed abandoned run(s): ${closed.join(", ")}`);
  } catch (err) {
    console.error("could not check for abandoned runs:", err);
  }
}
void sweep();
setInterval(() => void sweep(), 60_000).unref();

// More often, because someone may be watching the clock run out.
setInterval(() => {
  closeUnansweredRuns(db).catch((err) => console.error("could not check for old questions:", err));
}, 5_000).unref();

const port = Number(process.env.PORT ?? 3001);
serve({ fetch: app.fetch, port, hostname: hostFrom(process.env) }, ({ port }) => {
  console.log(`server listening on http://localhost:${port}`);
  console.log(
    `  payments: ${payments?.id ?? "fake"} · agents: ${llm ? "ready" : "disabled (no ANTHROPIC_API_KEY)"} · approvals: ${approverPasscode ? "on" : "off (no APPROVER_PASSCODE)"} · tracing: ${tracingEnabled ? "on" : "off"}`,
  );
  // Warms the prompt cache and reports which version each prompt resolved to,
  // so a misconfigured project is visible at boot rather than mid-purchase.
  void prefetchPrompts();
});

// A long-lived process still needs to flush on the way out, or the last run's
// spans die with it.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void flushTracing().finally(() => process.exit(0));
  });
}
