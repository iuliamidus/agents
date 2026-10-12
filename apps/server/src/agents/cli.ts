// Run one brief end to end from the command line.
//
//   pnpm --filter @openhouse/server run:brief "a warm wool jumper under £50" uk
//
// Prints the event trail as it happens, which is the same stream the console and
// the house will render — this is the plain-text renderer.

import { flushTracing, shutdownTracing } from "../observability/instrumentation.js";

import Anthropic from "@anthropic-ai/sdk";
import { REGIONS, type Region } from "@openhouse/schema";
import { createDb } from "../db.js";
import { createFetcher } from "../ingest/fetcher.js";
import { FakePaymentHandler } from "../payments/handler.js";
import { llmFromEnv } from "./llm.js";
import { startRun } from "./run.js";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const discover = args.includes("--discover");
  const positional = args.filter((a) => !a.startsWith("--"));
  const brief = positional[0];
  const region = (positional[1] ?? "uk") as Region;
  if (!brief) {
    console.error('usage: run:brief "<brief>" [uk|us] [--discover]');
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
  console.log(
    `region: ${region} (${REGIONS[region].currency})${discover ? " · open-web discovery on" : ""}\n`,
  );

  const result = await startRun({
    db: createDb(),
    llm,
    ...(discover
      ? {
          discovery: {
            anthropic: new Anthropic(),
            fetcher: createFetcher({ cacheDir: "data/cache" }),
          },
        }
      : {}),
    payments: new FakePaymentHandler(),
    brief,
    region,
    listener: (e) => {
      const detail = summarize(e);
      console.log(`  ${String(e.seq).padStart(2)} ${e.type.padEnd(28)} ${detail}`);
    },
  });

  console.log(`\nrun ${result.runId} → ${result.status}`);
}

function summarize(e: { type: string; payload: Record<string, unknown> }): string {
  const p = e.payload as Record<string, any>;
  switch (e.type) {
    case "brief.parsed":
      return `item="${p.intent.item}" budget=${p.intent.budget?.amount_minor ?? "none"}`;
    case "scout.source_queried":
      return `${p.source_id}: ${p.result_count} hit(s) for "${p.query}"`;
    case "scout.candidate_added":
      return `${p.candidate.title} — ${p.candidate.price.amount_minor}`;
    case "analyst.decided":
      return `${p.chosen.title} (${p.chosen.price.amount_minor}), ${p.alternatives_rejected.length} rejected`;
    case "treasurer.payment_authorized":
      return `${p.payment_id} for ${p.amount.amount_minor}`;
    case "run.blocked":
      return String(p.reason);
    case "run.completed":
      return `${p.product_id} for ${p.amount.amount_minor}`;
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
