// The orchestrator. Deliberately a straight sequence you can read top to bottom:
// this is the file someone opens to understand what the system does.

import { startActiveObservation, startObservation } from "@langfuse/tracing";
import { createGuardian } from "@openhouse/guardian";
import { type Policy, REGIONS, type Region, type RunMode } from "@openhouse/schema";
import { sql } from "drizzle-orm";
import type { Db } from "../db.js";
import { runs } from "../db/schema.js";
import { sqliteAuditStore } from "../guardian/audit-store.js";
import { DEMO_POLICIES } from "../guardian/policies.js";
import type { PaymentHandler } from "../payments/handler.js";
import type { LiveSources } from "../sources/index.js";
import { type EventListener, createEmitter } from "./emit.js";
import { guardTools } from "./guard.js";
import type { LlmClient } from "./llm.js";
import { parseIntent, runAnalyst, runScout, runTreasurer } from "./roles.js";
import { checkStore } from "./store-check.js";
import { FakeTokenSource, type TokenSource } from "./tokens.js";
import { checkoutTools } from "./tools/checkout.js";
import { handOffTools } from "./tools/handoff.js";
import type { AgentContext, RunState } from "./types.js";

export interface RunOptions {
  db: Db;
  llm: LlmClient;
  payments: PaymentHandler;
  /** Where Scout looks. Live in production, recorded in tests. */
  sources: LiveSources;
  /** Mints the buyer-side payment token. Defaults to the fake source. */
  tokens?: TokenSource;
  brief: string;
  region: Region;
  /** `human` ends at the shop's own link. `sandbox` ends in a Stripe test payment. */
  mode: RunMode;
  listener?: EventListener;
  /** Supplied by the caller so it can return the id before the run finishes. */
  runId?: string;
  /** The Guardian's limits. There is always a Guardian; only its limits can be changed. */
  policy?: Policy;
}

export interface RunResult {
  runId: string;
  status: "completed" | "blocked" | "failed";
}

export async function startRun(options: RunOptions): Promise<RunResult> {
  const { db, llm, payments, brief, region, mode, listener, sources } = options;
  const tokens = options.tokens ?? new FakeTokenSource();
  const runId = options.runId ?? `run_${crypto.randomUUID()}`;
  const currency = REGIONS[region].currency;
  const policy = options.policy ?? DEMO_POLICIES[region];
  const now = new Date().toISOString();

  db.insert(runs)
    .values({
      id: runId,
      brief,
      status: "running",
      intentJson: null,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  const emitter = createEmitter(db, runId, listener);
  const state: RunState = {
    runId,
    brief,
    intent: null,
    candidates: [],
    chosen: null,
    reasons: null,
    declineReason: null,
    checkout: null,
    storeCheck: null,
    ending: null,
    permit: null,
    stopped: null,
  };
  const ctx: AgentContext = { db, state, emit: emitter.emit };
  const guardian = createGuardian({
    policy,
    store: sqliteAuditStore(db),
    requote: (quote) => sources.requote(quote, region),
    emit: emitter.emit,
  });

  // One trace per run: a run is exactly Langfuse's definition of a trace, one
  // self-contained unit of work.
  return startActiveObservation("agent-run", async (root) => {
    root.update({ input: { brief, region, currency } });

    try {
      await ctx.emit({
        actor: "system",
        type: "run.created",
        payload: { brief_text: brief, region, currency, mode },
      });

      await step("parse-intent", () => parseIntent(ctx, llm, region));
      db.update(runs)
        .set({ intentJson: JSON.stringify(state.intent), updatedAt: new Date().toISOString() })
        .where(eqId(runId))
        .run();

      await step("scout", () => runScout(ctx, llm, sources, region));

      // No candidates is a legitimate outcome, not an error: Scout looked and
      // found nothing worth passing on. Recording it as a blocked run with a reason is
      // more useful to a reviewer than a stack trace.
      if (state.candidates.length === 0) {
        await ctx.emit({
          actor: "system",
          type: "run.blocked",
          payload: {
            reason: "scout found nothing that matched the brief",
            blocked_by: "no_suitable_candidate",
            rule: null,
          },
        });
        return finish(db, runId, root, "blocked");
      }

      await step("analyst", () => runAnalyst(ctx, llm, currency));

      // The Analyst looked at everything and found nothing worth buying. The
      // Treasurer never runs, so no checkout session is even opened.
      if (state.declineReason !== null) {
        await ctx.emit({
          actor: "system",
          type: "run.blocked",
          payload: {
            reason: `analyst declined every candidate: ${state.declineReason}`,
            blocked_by: "no_suitable_candidate",
            rule: null,
          },
        });
        return finish(db, runId, root, "blocked");
      }

      await step("check-store", () => checkStore(ctx, sources));

      // A human sees the difference beside the link and decides. A sandbox run
      // has nobody to ask, so it stops rather than pay a price the shop
      // doesn't charge.
      const check = state.storeCheck;
      if (
        mode === "sandbox" &&
        (check?.result === "price_differs" || check?.result === "currency_differs")
      ) {
        await ctx.emit({
          actor: "system",
          type: "run.blocked",
          payload: { reason: check.detail, blocked_by: "store_price_mismatch", rule: null },
        });
        return finish(db, runId, root, "blocked");
      }

      // The mode decides which tools exist. A `human` run has none that can pay.
      const tools = mode === "human" ? handOffTools() : checkoutTools(payments, tokens);
      await step("treasurer", () =>
        runTreasurer(ctx, llm, guardTools(tools, guardian, mode), currency, mode),
      );

      // How it actually ended, not what the Analyst chose. If those ever differ,
      // the last line of the trail has to be the one that is true.
      const ending = state.ending;
      if (!ending) {
        await ctx.emit({
          actor: "system",
          type: "run.blocked",
          // The Guardian's reason when it said no. Otherwise the Treasurer just stopped.
          payload: state.stopped ?? {
            reason:
              mode === "human"
                ? "treasurer finished without handing over a link"
                : "treasurer finished without authorizing a payment",
            blocked_by: "error",
            rule: null,
          },
        });
        return finish(db, runId, root, "blocked");
      }

      await ctx.emit({
        actor: "system",
        type: "run.completed",
        payload: {
          outcome: ending.outcome,
          quote_id: ending.quoteId,
          quantity: ending.quantity,
          amount: ending.amount,
        },
      });
      root.update({ output: ending });
      return finish(db, runId, root, "completed");
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      // The run's own trail records the failure. Emitting here rather than only
      // logging means a failed run is still reviewable in the console.
      await ctx
        .emit({
          actor: "system",
          type: "run.blocked",
          payload: { reason, blocked_by: "error", rule: null },
        })
        .catch(() => {
          // If even the terminal event cannot be recorded, there is nothing
          // further to record it with.
        });
      root.update({ level: "ERROR", statusMessage: reason });
      return finish(db, runId, root, "failed");
    }
  });
}

// Each pipeline stage gets its own span, so the trace shows which step was slow
// or failed without reading the code.
async function step(name: string, fn: () => Promise<void>): Promise<void> {
  const span = startObservation(name, {}, { asType: "agent" });
  try {
    await fn();
    span.end();
  } catch (err) {
    span
      .update({ level: "ERROR", statusMessage: err instanceof Error ? err.message : String(err) })
      .end();
    throw err;
  }
}

function finish(
  db: Db,
  runId: string,
  root: { update: (a: Record<string, unknown>) => unknown },
  status: RunResult["status"],
): RunResult {
  db.update(runs).set({ status, updatedAt: new Date().toISOString() }).where(eqId(runId)).run();
  root.update({ metadata: { status } });
  return { runId, status };
}

function eqId(runId: string) {
  return sql`${runs.id} = ${runId}`;
}
