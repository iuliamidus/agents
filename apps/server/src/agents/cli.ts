// Node version gate. Must precede every other import: better-sqlite3 fails at
// import time on the wrong Node ABI, with a message that does not name the fix.
import "../preflight.js";

// Run one brief end to end from the command line.
//
//   pnpm --filter @openhouse/server run:brief "a warm wool jumper under £50" uk
//
// Prints the event trail as it happens, which is the same stream the console and
// the house will render — this is the plain-text renderer.

import { flushTracing, shutdownTracing } from "../observability/instrumentation.js";

import { type Event, REGIONS, type Region } from "@openhouse/schema";
import { createDb } from "../db.js";
import { FakePaymentHandler } from "../payments/handler.js";
import { liveSources } from "../sources/index.js";
import { llmFromEnv } from "./llm.js";
import { startRun } from "./run.js";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const mode = args.includes("--sandbox") ? "sandbox" : "human";
  const positional = args.filter((a) => !a.startsWith("--"));
  const brief = positional[0];
  const region = (positional[1] ?? "uk") as Region;
  if (!brief) {
    console.error('usage: run:brief "<brief>" [uk|us] [--sandbox]');
    process.exit(1);
  }
  if (!(region in REGIONS)) {
    console.error(
      `unknown region "${region}" — expected one of: ${Object.keys(REGIONS).join(", ")}`,
    );
    process.exit(1);
  }

  const llm = llmFromEnv();
  if (!llm) {
    console.error("ANTHROPIC_API_KEY is not set in .env — agent runs need a model.");
    process.exit(1);
  }

  console.log(`brief:  ${brief}`);
  console.log(`region: ${region} (${REGIONS[region].currency})\n`);

  const result = await startRun({
    db: createDb(),
    llm,
    sources: liveSources(),
    payments: new FakePaymentHandler(),
    brief,
    region,
    mode,
    listener: (e) => {
      const detail = summarize(e);
      console.log(`  ${String(e.seq).padStart(2)} ${e.type.padEnd(28)} ${detail}`);
    },
  });

  console.log(`\nrun ${result.runId} → ${result.status}`);
}

// Narrows on the typed Event union rather than indexing an `any` payload, so a
// new event type added to the schema shows up here as a missing case instead of
// an `undefined` in the terminal. Same discipline as the web renderer.
function summarize(e: Event): string {
  switch (e.type) {
    case "brief.parsed": {
      const i = e.payload.intent;
      return `item="${i.item}" budget=${i.budget?.amount_minor ?? "none"}`;
    }
    case "scout.source_queried":
      return e.payload.error
        ? `${e.payload.source_id}: failed, ${e.payload.error} ("${e.payload.query ?? ""}")`
        : `${e.payload.source_id}: ${e.payload.result_count} hit(s) for "${e.payload.query ?? ""}"`;
    case "scout.candidate_added":
      return `${e.payload.quote.title} — ${e.payload.quote.price.amount_minor} at ${e.payload.quote.merchant}`;
    case "analyst.decided":
      return `${e.payload.chosen.title} (${e.payload.chosen.price.amount_minor}), ${e.payload.alternatives_rejected.length} rejected`;
    case "analyst.declined":
      return `bought nothing, ${e.payload.candidates_rejected.length} rejected: ${e.payload.reason}`;
    case "treasurer.store_checked":
      return `${e.payload.result}: ${e.payload.detail}${e.payload.store_price ? ` (${e.payload.store_price.amount_minor} ${e.payload.store_price.currency})` : ""}`;
    case "guardian.requoted":
      return e.payload.fresh.status === "fetched"
        ? `${e.payload.original.price.amount_minor} when found, ${e.payload.fresh.price.amount_minor} now`
        : `no price: ${e.payload.fresh.reason}`;
    case "guardian.evaluated":
      return `${e.payload.verdict}${e.payload.rules
        .filter((r) => r.verdict !== "pass")
        .map((r) => `; ${r.rule} ${r.verdict}: ${r.detail}`)
        .join("")}`;
    case "guardian.refused":
      return e.payload.reason;
    case "treasurer.checkout_handed_off":
      return `${e.payload.amount.amount_minor} before shipping, pay here: ${e.payload.url}`;
    case "treasurer.payment_authorized":
      return `${e.payload.payment_id} for ${e.payload.amount.amount_minor}`;
    case "run.blocked":
      return e.payload.reason;
    case "run.completed":
      return `${e.payload.outcome}: ${e.payload.quantity} × ${e.payload.quote_id} for ${e.payload.amount.amount_minor}`;
    // The remaining lifecycle events carry nothing worth a one-line summary in
    // a terminal; the type column already says what happened.
    default:
      return "";
  }
}

main()
  .then(async () => {
    await flushTracing();
    await shutdownTracing();
  })
  .catch(async (err) => {
    console.error(err instanceof Error ? err.message : err);
    await flushTracing();
    await shutdownTracing();
    process.exit(1);
  });
