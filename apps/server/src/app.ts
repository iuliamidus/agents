import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { ownPagesOnly, webOriginsFrom } from "./access.js";
import { createAcpRoutes } from "./acp/routes.js";
import type { LlmClient } from "./agents/llm.js";
import { createRunRoutes } from "./agents/routes.js";
import { type TokenSource, tokenSourceFromEnv } from "./agents/tokens.js";
import type { Db } from "./db.js";
import { FakePaymentHandler, type PaymentHandler } from "./payments/handler.js";
import { type LiveSources, liveSources } from "./sources/index.js";

export interface AppDeps {
  db: Db;
  /** Null when no ANTHROPIC_API_KEY is set; run endpoints then return 503. */
  llm?: LlmClient | null;
  /** Buyer-side payment token minting; defaults from the environment. */
  tokens?: TokenSource;
  /** Where Scout looks for products; defaults to the live sources. */
  sources?: LiveSources;
  // Defaults to the fake handler so local runs and tests work without secrets.
  payments?: PaymentHandler;
  /** What a person types to approve a purchase. Null turns approvals off. */
  approverPasscode?: string | null;
  /** Where our own pages are served from. Other sites may not start anything. */
  webOrigins?: string[];
}

// Build the Hono app from its dependencies. Kept dependency-injected (db,
// payments) so tests can drive it via app.request() with an in-memory DB and a
// swapped-in payment handler — no socket, no real processor.
export function createApp({
  db,
  payments = new FakePaymentHandler(),
  llm = null,
  tokens = tokenSourceFromEnv(),
  sources = liveSources(),
  webOrigins = webOriginsFrom({}),
  approverPasscode = null,
}: AppDeps): Hono {
  const app = new Hono();
  app.use("*", ownPagesOnly(webOrigins));

  app.get("/healthz", (c) => c.json({ ok: true }));

  app.get("/events", (c) =>
    streamSSE(c, async (stream) => {
      await stream.writeSSE({ event: "hello", data: JSON.stringify({ ready: true }) });
      while (!stream.aborted) {
        await stream.sleep(15_000);
        await stream.writeSSE({ event: "heartbeat", data: JSON.stringify({ ts: Date.now() }) });
      }
    }),
  );

  // ACP merchant endpoints (checkout sessions).
  app.route("/", createAcpRoutes(db, payments));

  // Agent runs: create, read, and tail the event stream.
  app.route("/", createRunRoutes(db, llm, payments, tokens, sources, approverPasscode));

  return app;
}
