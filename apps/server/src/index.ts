// Node version gate. Must precede every other import: better-sqlite3 fails at
// import time on the wrong Node ABI, with a message that does not name the fix.
import "./preflight.js";

// Tracing setup must come first: OpenTelemetry has to install its global
// provider before any traced code is imported, or spans are silently dropped.
import { flushTracing, tracingEnabled } from "./observability/instrumentation.js";

import Anthropic from "@anthropic-ai/sdk";
import { serve } from "@hono/node-server";
import type { DiscoveryDeps } from "./agents/discover.js";
import { llmFromEnv } from "./agents/llm.js";
import { createApp } from "./app.js";
import { createDb } from "./db.js";
import { createFetcher } from "./ingest/fetcher.js";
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

// Open-web discovery shares the agents' key but bypasses the LlmClient seam:
// web_search is a *server-side* tool, so Anthropic runs the search loop, not us.
// The same Fetcher the declared sources use enforces robots.txt and caching.
const discovery: DiscoveryDeps | undefined = process.env.ANTHROPIC_API_KEY
  ? {
      anthropic: new Anthropic(),
      fetcher: createFetcher({ cacheDir: "data/cache" }),
    }
  : undefined;

const app = createApp({ db: createDb(), payments, llm, discovery });

const port = Number(process.env.PORT ?? 3001);
serve({ fetch: app.fetch, port }, ({ port }) => {
  console.log(`server listening on http://localhost:${port}`);
  console.log(
    `  payments: ${payments?.id ?? "fake"} · agents: ${llm ? "ready" : "disabled (no ANTHROPIC_API_KEY)"} · tracing: ${tracingEnabled ? "on" : "off"}`,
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
