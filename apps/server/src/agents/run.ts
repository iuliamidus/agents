// The orchestrator. Deliberately a straight sequence you can read top to bottom:
// this is the file someone opens to understand what the system does.

import { startActiveObservation, startObservation } from "@langfuse/tracing";
import { REGIONS, type Region } from "@openhouse/schema";
import { sql } from "drizzle-orm";
import type { Db } from "../db.js";
import { runs } from "../db/schema.js";
import type { PaymentHandler } from "../payments/handler.js";
import { type DiscoveryDeps, runDiscovery } from "./discover.js";
import { type EventListener, createEmitter } from "./emit.js";
import type { LlmClient } from "./llm.js";
import { parseIntent, runAnalyst, runScout, runTreasurer } from "./roles.js";
import { FakeTokenSource, type TokenSource } from "./tokens.js";
import { checkoutTools } from "./tools/checkout.js";
import { type AgentContext, type RunState, type ToolMiddleware, applyMiddleware } from "./types.js";

export interface RunOptions {
  db: Db;
  llm: LlmClient;
  payments: PaymentHandler;
  /** Mints the buyer-side payment token. Defaults to the fake source. */
  tokens?: TokenSource;
  brief: string;
  region: Region;
  listener?: EventListener;
  /** Supplied by the caller so it can return the id before the run finishes. */
  runId?: string;
  /**
   * Empty in W3. W4 passes [withGuardian(policy, auditStore)] and nothing else
   * in this file changes — that is the point of the seam.
   */
  middleware?: ToolMiddleware[];
  /**
   * Open-web discovery before Scout. Opt-in: it costs a web search, several page
   * fetches and tens of seconds, and most runs do not need it.
   */
  discovery?: DiscoveryDeps;
}

export interface RunResult {
  runId: string;
  status: "completed" | "blocked" | "failed";
}

export async function startRun(options: RunOptions): Promise<RunResult> {
  const { db, llm, payments, brief, region, listener, middleware = [], discovery } = options;
  const tokens = options.tokens ?? new FakeTokenSource();
  const runId = options.runId ?? `run_${crypto.randomUUID()}`;
  const currency = REGIONS[region].currency;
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
    declineReason: null,
    checkout: null,
    purchase: null,
  };
  const ctx: AgentContext = { db, state, emit: emitter.emit };

  // One trace per run: a run is exactly Langfuse's definition of a trace, one
  // self-contained unit of work.
  return startActiveObservation("agent-run", async (root) => {
    root.update({ input: { brief, region, currency } });

    try {
      await ctx.emit({
        actor: "system",
        type: "run.created",
        // Sandbox is the only ending built so far; `human` arrives with live Scout.
        payload: { brief_text: brief, region, currency, mode: "sandbox" },
      });

      await step("parse-intent", () => parseIntent(ctx, llm, region));
      db.update(runs)
        .set({ intentJson: JSON.stringify(state.intent), updatedAt: new Date().toISOString() })
        .where(eqId(runId))
        .run();

      // Enlarge the catalogue first, if asked. Scout then searches whatever is
      // there — including anything discovery just added.
      if (discovery) {
        await step("discover", () => runDiscovery(ctx, discovery, currency).then(() => undefined));
      }

      await step("scout", () => runScout(ctx, currency));

      // No candidates is a legitimate outcome, not an error: the catalogue
      // genuinely had nothing. Recording it as a blocked run with a reason is
      // more useful to a reviewer than a stack trace.
      if (state.candidates.length === 0) {
        await ctx.emit({
          actor: "system",
          type: "run.blocked",
          payload: {
            reason: `no candidates in the ${currency} catalogue matched the brief`,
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

      await step("treasurer", () =>
        runTreasurer(
          ctx,
          llm,
          applyMiddleware(checkoutTools(payments, tokens), middleware),
          currency,
        ),
      );

      // What was paid for, not what the Analyst chose. If those ever differ, the
      // last line of the trail has to be the one that is true.
      const purchase = state.purchase;
      if (!purchase) {
        await ctx.emit({
          actor: "system",
          type: "run.blocked",
          payload: {
            reason: "treasurer finished without authorizing a payment",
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
          outcome: "purchased",
          quote_id: purchase.quoteId,
          quantity: purchase.quantity,
          amount: purchase.amount,
        },
      });
      root.update({ output: purchase });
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
