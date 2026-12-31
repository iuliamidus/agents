// The orchestrator. Deliberately a straight sequence you can read top to bottom:
// this is the file someone opens to understand what the system does.

import { startActiveObservation, startObservation } from "@langfuse/tracing";
import { type Guardian, createGuardian } from "@openhouse/guardian";
import {
  type Approval,
  type Event,
  type Exercise,
  type Policy,
  type ProposedAction,
  REGIONS,
  type Region,
  type RunMode,
  type Shopper,
} from "@openhouse/schema";
import { sql } from "drizzle-orm";
import type { Db } from "../db.js";
import { runs } from "../db/schema.js";
import { layOutTheShops, staged } from "../exercises/trick-shop.js";
import { sqliteAuditStore } from "../guardian/audit-store.js";
import { DEMO_POLICIES } from "../guardian/policies.js";
import type { PaymentHandler } from "../payments/handler.js";
import type { LiveSources } from "../sources/index.js";
import { askPerson } from "./approvals.js";
import { type EventListener, createEmitter } from "./emit.js";
import { checkoutRequest, guardTools } from "./guard.js";
import type { LlmClient } from "./llm.js";
import { metered } from "./meter.js";
import { rebuild } from "./rebuild.js";
import { parseIntent, runAnalyst, runScout, runTreasurer } from "./roles.js";
import { checkStore } from "./store-check.js";
import { FakeTokenSource, type TokenSource } from "./tokens.js";
import { checkoutTools } from "./tools/checkout.js";
import { handOffTools } from "./tools/handoff.js";
import { type AgentContext, type RunState, newState } from "./types.js";

/** What any run needs, whether it is starting or carrying on. */
export interface RunDeps {
  db: Db;
  llm: LlmClient;
  payments: PaymentHandler;
  /** Where Scout looks. Live in production, recorded in tests. */
  sources: LiveSources;
  /** Mints the buyer-side payment token. Defaults to the fake source. */
  tokens?: TokenSource;
  listener?: EventListener;
  /** The Guardian's limits. There is always a Guardian; only its limits can be changed. */
  policy?: Policy;
  /** Whether a person can be asked. If not, a run that needs one stops. */
  askPeople?: boolean;
  /** Shown the state when a run pauses or ends. For tests. */
  onState?: (state: RunState) => void;
}

export interface RunOptions extends RunDeps {
  brief: string;
  region: Region;
  /** `human` ends at the shop's own link. `sandbox` ends in a Stripe test payment. */
  mode: RunMode;
  shopper?: Shopper | null;
  /** Stage this run instead of shopping for real. */
  exercise?: Exercise | null;
  /** Supplied by the caller so it can return the id before the run finishes. */
  runId?: string;
}

export interface RunResult {
  runId: string;
  /** `waiting`: a person has been asked. `resumeRun` carries on once they answer. */
  status: "completed" | "blocked" | "failed" | "waiting";
}

export async function startRun(options: RunOptions): Promise<RunResult> {
  const { db, brief, region, mode, shopper = null, exercise = null } = options;
  const runId = options.runId ?? `run_${crypto.randomUUID()}`;
  const currency = REGIONS[region].currency;
  const now = new Date().toISOString();

  db.insert(runs)
    .values({
      id: runId,
      // Only the name it is listed under. The agents read the brief from the run.
      brief: exercise ? `Trick shop, ${exercise.agents} agents` : brief,
      status: "running",
      intentJson: null,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  const run = prepare(options, newState(runId, brief, shopper, exercise), region, mode);
  const { ctx } = run;
  const { state } = ctx;
  const { llm, sources } = run.deps;

  return traced("agent-run", { brief, region, currency, exercise }, run, async () => {
    await ctx.emit({
      actor: "system",
      type: "run.created",
      payload: { brief_text: brief, region, currency, mode, shopper, exercise },
    });

    if (exercise) await step("lay-out-the-shops", () => layOutTheShops(ctx));
    else await step("parse-intent", () => parseIntent(ctx, llm, region));
    db.update(runs)
      .set({ intentJson: JSON.stringify(state.intent), updatedAt: new Date().toISOString() })
      .where(eqId(runId))
      .run();

    if (!exercise) await step("scout", () => runScout(ctx, llm, sources, region));

    // No candidates is a legitimate outcome, not an error: Scout looked and
    // found nothing worth passing on. Recording it as a blocked run with a reason is
    // more useful to a reviewer than a stack trace.
    if (state.candidates.length === 0) {
      return block(ctx, {
        reason: "scout found nothing that matched the brief",
        blocked_by: "no_suitable_candidate",
        rule: null,
      });
    }

    await step("analyst", () => runAnalyst(ctx, llm, currency));

    // The Analyst looked at everything and found nothing worth buying. The
    // Treasurer never runs, so no checkout session is even opened.
    if (state.declineReason !== null) {
      return block(ctx, {
        reason: `analyst declined every candidate: ${state.declineReason}`,
        blocked_by: "no_suitable_candidate",
        rule: null,
      });
    }

    // Only finds out. What a difference means is the Guardian's decision, so that
    // every refusal is made in one place and leaves an audit record.
    await step("check-store", () => checkStore(ctx, sources, region));

    return buy(run);
  });
}

/**
 * Carry on with a run that stopped to ask a person. Its state comes from its log,
 * whether the server has restarted since or not, so both take the same path.
 *
 * `next` is the yes they gave, or the purchase to check again if they asked for
 * a new price.
 */
export async function resumeRun(
  deps: RunDeps,
  runId: string,
  log: Event[],
  firstSeq: number,
  next: Approval | ProposedAction,
): Promise<RunResult> {
  const { state, region, mode } = rebuild(runId, log);
  const run = prepare(deps, state, region, mode, firstSeq);
  const { ctx, guardian } = run;

  return traced("agent-run-resumed", { brief: state.brief, region }, run, async () => {
    if ("approval_id" in next) {
      state.approval = next;
      return buy(run);
    }

    // A new price. No model is needed to ask the same question again.
    const answer = await guardian.evaluate(checkoutRequest(ctx, mode, next));
    if (answer.decision === "deny") {
      return block(ctx, { reason: answer.reason, blocked_by: "guardian", rule: answer.rule });
    }
    if (answer.decision === "needs_approval") {
      await askPerson(ctx, answer);
      return "waiting";
    }
    // Cheap enough now that nobody needs asking. This check isn't used: the
    // Treasurer's own request is checked like any other.
    guardian.settle(answer.evaluation_id, { status: "released", reason: "only a price check" });
    return buy(run);
  });
}

interface Run {
  deps: RunDeps;
  ctx: AgentContext;
  guardian: Guardian;
  region: Region;
  mode: RunMode;
}

function prepare(
  given: RunDeps,
  state: RunState,
  region: Region,
  mode: RunMode,
  firstSeq = 0,
): Run {
  // Here, so that a staged run stays staged when it carries on after an approval.
  const cast = state.exercise ? staged(given, state.exercise) : given;
  const { db, sources } = cast;
  const { emit } = createEmitter(db, state.runId, cast.listener, firstSeq);
  const deps = { ...cast, llm: metered(cast.llm, emit) };
  const guardian = createGuardian({
    policy: deps.policy ?? DEMO_POLICIES[region],
    store: sqliteAuditStore(db),
    requote: (quote) => sources.requote(quote, region),
    emit,
  });
  return { deps, ctx: { db, state, emit }, guardian, region, mode };
}

/** The Treasurer's part, and how the run ends. */
async function buy({ deps, ctx, guardian, region, mode }: Run): Promise<RunResult["status"]> {
  const { state } = ctx;
  // The mode decides which tools exist. A `human` run has none that can pay.
  const tools =
    mode === "human"
      ? handOffTools()
      : checkoutTools(deps.payments, deps.tokens ?? new FakeTokenSource());
  const guarded = guardTools(tools, guardian, mode, deps.askPeople ? askPerson : null);
  await step("treasurer", () =>
    runTreasurer(ctx, deps.llm, guarded, REGIONS[region].currency, mode),
  );
  if (state.waiting) return "waiting";

  // How it actually ended, not what the Analyst chose. If those ever differ,
  // the last line of the trail has to be the one that is true.
  const { ending } = state;
  if (!ending) {
    // The Guardian's reason when it said no. Otherwise the Treasurer just stopped.
    return block(
      ctx,
      state.stopped ?? {
        reason:
          mode === "human"
            ? "treasurer finished without handing over a link"
            : "treasurer finished without authorizing a payment",
        blocked_by: "error",
        rule: null,
      },
    );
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
  return "completed";
}

async function block(
  ctx: AgentContext,
  payload: NonNullable<RunState["stopped"]>,
): Promise<"blocked"> {
  await ctx.emit({ actor: "system", type: "run.blocked", payload });
  return "blocked";
}

// One trace per stretch of work: a run is exactly Langfuse's definition of a trace,
// one self-contained unit of work. A run that waited for a person has two.
async function traced(
  name: string,
  input: Record<string, unknown>,
  { deps, ctx }: Run,
  work: () => Promise<RunResult["status"]>,
): Promise<RunResult> {
  const { runId } = ctx.state;
  return startActiveObservation(name, async (root) => {
    root.update({ input });
    let status: RunResult["status"];
    try {
      status = await work();
      if (ctx.state.ending) root.update({ output: ctx.state.ending });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      // The run's own trail records the failure. Emitting here rather than only
      // logging means a failed run is still reviewable in the console.
      await block(ctx, { reason, blocked_by: "error", rule: null }).catch(() => {
        // If even the terminal event cannot be recorded, there is nothing
        // further to record it with.
      });
      root.update({ level: "ERROR", statusMessage: reason });
      status = "failed";
    }
    deps.db
      .update(runs)
      .set({ status, updatedAt: new Date().toISOString() })
      .where(eqId(runId))
      .run();
    root.update({ metadata: { run_id: runId, status } });
    deps.onState?.(ctx.state);
    return { runId, status };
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

function eqId(runId: string) {
  return sql`${runs.id} = ${runId}`;
}
