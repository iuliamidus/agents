// Node version gate. Must precede every other import, as in cli.ts.
import "../preflight.js";

// Give the real Analyst a saved run's finds again, to see what a change to its
// instructions does to its answer. Each time is one paid request.
//
//   pnpm --filter @openhouse/server analyst:again <run_id> [times]
//
// Nothing is saved: the run keeps the decision it was made with. Each answer is
// printed above what the Analyst was shown, so its words can be checked.
//
// Shopify is asked again (free) for each description and condition, since older runs
// kept less of them. The price stays as it was. An item no longer listed is given as
// saved, and marked.

import { type Quote, REGIONS, type Region } from "@openhouse/schema";
import { createDb } from "../db.js";
import { lookUpShopifyVariant } from "../sources/shopify-catalog.js";
import { llmFromEnv } from "./llm.js";
import { loadEvents } from "./log.js";
import { metered } from "./meter.js";
import { rebuild } from "./rebuild.js";
import { runAnalyst } from "./roles.js";

const MOST = 5;

async function refreshed(quote: Quote, region: Region): Promise<Quote> {
  const { source, variant_ref: id, price } = quote;
  const now =
    source === "shopify_catalog" && id
      ? await lookUpShopifyVariant({ id, region, currency: price.currency }).catch(() => null)
      : null;
  if (!now) console.log(`as saved, may be cut short: ${quote.quote_id} ${quote.title}`);
  return now ? { ...quote, description: now.description, condition: now.condition } : quote;
}

async function main(): Promise<void> {
  const [runId, count = "1"] = process.argv.slice(2);
  const times = Number(count);
  if (!runId || !Number.isInteger(times) || times < 1 || times > MOST) {
    throw new Error(`usage: analyst:again <run_id> [times, up to ${MOST}]`);
  }
  const llm = llmFromEnv();
  if (!llm) throw new Error("ANTHROPIC_API_KEY is not set in .env: the Analyst needs a model.");

  const db = createDb();
  const { events: log } = loadEvents(db, runId);
  const { state: saved, region } = rebuild(runId, log);
  const candidates: Quote[] = [];
  for (const quote of saved.candidates) candidates.push(await refreshed(quote, region));

  for (let i = 1; i <= times; i++) {
    const { state } = rebuild(runId, log);
    state.candidates = candidates;
    state.chosen = null;
    state.reasons = null;
    const emit = async (e: { type: string; payload: unknown }) => {
      if (e.type === "analyst.shortlisted") return;
      console.log(`\n── ${i}: ${e.type}\n${JSON.stringify(e.payload, null, 2)}`);
    };
    await runAnalyst({ db, state, emit }, metered(llm, emit), REGIONS[region].currency);
  }

  console.log("\n── what it was shown");
  for (const q of candidates) {
    console.log(`\n${q.quote_id} ${q.title} (${q.condition ?? "not stated"})\n${q.description}`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
