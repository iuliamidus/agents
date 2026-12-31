// The gateway. Every checkout asks here first.
//
//   evaluate  may this go ahead?       (looks the price up again, runs seven rules)
//   redeem    I am about to do it      (works once, for exactly what was allowed)
//   settle    this is how it ended
//
// Everything it needs is passed in, and anything that breaks is a no.

import {
  type Approval,
  type AuditRecord,
  AuditRecord as AuditRecordSchema,
  type Event,
  type FreshPrice,
  FreshPrice as FreshPriceSchema,
  type GuardianRule,
  type Money,
  type Policy,
  type Quote,
  type Rail,
  type RejectedCandidate,
  type RunMode,
  type StoreCheckResult,
} from "@openhouse/schema";
import { combine } from "./combine.js";
import { amountOf, evaluateRules } from "./rules.js";
import { type AuditStore, checkoutsSince, hasLapsed, spentByRun } from "./store.js";

type Draft<T> = T extends Event ? Pick<T, "actor" | "type" | "payload"> : never;
/** The three events a Guardian writes, without the envelope the log adds. */
export type GuardianEvent = Draft<
  Extract<Event, { type: "guardian.requoted" | "guardian.evaluated" | "guardian.refused" }>
>;

export interface GuardianDeps {
  policy: Policy;
  /** Looks up the same item's price now. May throw, or never answer. */
  requote: (quote: Quote) => Promise<FreshPrice>;
  store: AuditStore;
  emit: (event: GuardianEvent) => Promise<void>;
  now?: () => Date;
  /** How long `requote` gets before it counts as no answer. */
  requote_timeout_ms?: number;
}

export interface CheckoutRequest {
  run_id: string;
  mode: RunMode;
  rail: Rail | null;
  /** The only part a model supplies. Everything else comes from our own records. */
  requested: { quote_id: string; quantity: number };
  /** How many the shopper wants. From our own records, like everything below. */
  agreed_quantity: number;
  brief: { text: string; budget: Money | null };
  chosen: Quote;
  rationale: string;
  alternatives_rejected: RejectedCandidate[];
  store_check: StoreCheckResult;
  approval: Approval | null;
}

export type Answer =
  | { decision: "allow"; evaluation_id: string; amount: Money; expires_at: string }
  | {
      decision: "needs_approval";
      evaluation_id: string;
      amount: Money;
      rule: GuardianRule;
      reason: string;
    }
  | { decision: "deny"; rule: GuardianRule | null; reason: string };

export type Outcome = Extract<AuditRecord, { kind: "settlement" }>["outcome"];
export type Used = { ok: true } | { ok: false; reason: string };

export interface Guardian {
  /** Never throws. If something breaks, the answer is `deny`. */
  evaluate(request: CheckoutRequest): Promise<Answer>;
  /** Use up an `allow`, just before acting on it. Works once, for exactly what was allowed. */
  redeem(evaluationId: string, action: { quote_id: string; quantity: number; amount: Money }): Used;
  /** Say how it ended. A payment that failed gives its money back to the budget. */
  settle(evaluationId: string, outcome: Outcome): Used;
}

/** How long an unused `allow` lasts. */
export const ALLOW_TTL_MS = 2 * 60_000;

type Evaluation = Extract<AuditRecord, { kind: "evaluation" }>;

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));
const newId = () => crypto.randomUUID();

export function createGuardian(deps: GuardianDeps): Guardian {
  const { policy, store, emit, now = () => new Date(), requote_timeout_ms = 10_000 } = deps;

  return {
    async evaluate(request) {
      try {
        const wrong = whatIsWrong(request);
        if (wrong) return await refuse(request, wrong);

        // The only slow step, and it comes first. From here to the saved record
        // nothing waits, so no other checkout can get in between.
        const fresh = await lookUp(request.chosen);
        const record = store.transaction(() => decide(request, fresh));

        try {
          await announce(record);
        } catch (err) {
          // No trail, no purchase. Give the money back rather than hold it.
          if (record.decision === "allow") {
            settle(record.record_id, { status: "released", reason: message(err) });
          }
          throw err;
        }
        return answerFrom(record);
      } catch (err) {
        return { decision: "deny", rule: null, reason: `the check itself failed: ${message(err)}` };
      }
    },

    redeem(evaluationId, action) {
      return attempt(() => {
        const { evaluation, used, settled } = history(evaluationId);
        if (used || settled) return "this permission has already been used";
        if (hasLapsed(evaluation, now())) return "this permission has lapsed";
        const { quote_id, quantity, amount } = evaluation.action;
        if (
          action.quote_id !== quote_id ||
          action.quantity !== quantity ||
          action.amount.amount_minor !== amount.amount_minor ||
          action.amount.currency !== amount.currency
        ) {
          return "this is not what was allowed";
        }
        store.append({
          ...stamp(evaluation.run_id),
          kind: "redemption",
          evaluation_id: evaluationId,
        });
        return null;
      });
    },

    settle,
  };

  // ── Before the rules ──────────────────────────────────────────────────────

  function whatIsWrong({
    requested,
    agreed_quantity: agreed,
    chosen,
  }: CheckoutRequest): string | null {
    if (requested.quote_id !== chosen.quote_id) return "not the quote that was decided on";
    if (!Number.isSafeInteger(requested.quantity) || requested.quantity < 1) {
      return "not a quantity anyone can buy";
    }
    // No spending limit can catch this one: five of something cheap is still cheap.
    if (requested.quantity !== agreed) {
      const were = (n: number) => (n === 1 ? "was" : "were");
      return `${requested.quantity} ${were(requested.quantity)} asked for, and ${agreed} ${were(agreed)} agreed`;
    }
    return null;
  }

  async function refuse({ run_id, requested }: CheckoutRequest, reason: string): Promise<Answer> {
    const what = {
      requested_quote_id: requested.quote_id,
      requested_quantity: requested.quantity,
      reason,
    };
    store.append({ ...stamp(run_id), kind: "refusal", ...what });
    await emit({ actor: "guardian", type: "guardian.refused", payload: what });
    return { decision: "deny", rule: null, reason };
  }

  // Failing to get a price is an answer, not an error: it is recorded, and the
  // stale-quote guard turns it into a denial.
  async function lookUp(quote: Quote): Promise<FreshPrice> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const reply = await Promise.race([
        deps.requote(quote),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`no answer within ${requote_timeout_ms} ms`)),
            requote_timeout_ms,
          );
        }),
      ]);
      const parsed = FreshPriceSchema.safeParse(reply);
      return parsed.success
        ? parsed.data
        : { status: "unavailable", reason: "the answer was not a price" };
    } catch (err) {
      return { status: "unavailable", reason: message(err) };
    } finally {
      clearTimeout(timer);
    }
  }

  // ── The decision, saved in the same step ──────────────────────────────────

  function decide(request: CheckoutRequest, fresh: FreshPrice): Evaluation {
    const { run_id, mode, rail, brief, chosen, requested, store_check } = request;
    const at = now();
    const past = store.records();
    const windowStart = new Date(at.getTime() - policy.velocity.window_minutes * 60_000);
    const amount = amountOf({ chosen, fresh, quantity: requested.quantity });

    const rules = evaluateRules({
      policy,
      mode,
      brief_budget: brief.budget,
      chosen,
      quantity: requested.quantity,
      fresh,
      store_check,
      spent_minor: spentByRun(past, run_id, at),
      recent_checkouts: checkoutsSince(past, windowStart),
    });
    const verdict = combine(rules);

    // An approval can only answer a question. It is not looked at when a rule
    // failed, or when nobody needed to ask.
    const approval =
      verdict === "needs_approval" && covers(request.approval, request, amount, at, past)
        ? request.approval
        : null;
    const decision = approval ? "allow" : verdict;

    const record = AuditRecordSchema.parse({
      ...stamp(run_id, at),
      kind: "evaluation",
      mode,
      brief,
      chosen,
      rationale: request.rationale,
      alternatives_rejected: request.alternatives_rejected,
      store_check,
      fresh,
      action: {
        kind: "checkout",
        quote_id: chosen.quote_id,
        quantity: requested.quantity,
        merchant: chosen.merchant,
        amount,
        rail,
        quote: { quoted_amount: chosen.price, quoted_at: chosen.fetched_at },
      },
      policy_version: policy.version,
      rules,
      decision,
      approval,
      expires_at: decision === "allow" ? new Date(at.getTime() + ALLOW_TTL_MS).toISOString() : null,
    }) as Evaluation;
    store.append(record);
    return record;
  }

  function covers(
    approval: Approval | null,
    { requested }: CheckoutRequest,
    amount: Money,
    at: Date,
    past: AuditRecord[],
  ): boolean {
    if (!approval) return false;
    const usedBefore = past.some(
      (r) => r.kind === "evaluation" && r.approval?.approval_id === approval.approval_id,
    );
    return (
      !usedBefore &&
      approval.quote_id === requested.quote_id &&
      requested.quantity <= approval.quantity &&
      amount.currency === approval.max_amount.currency &&
      amount.amount_minor <= approval.max_amount.amount_minor &&
      at.getTime() < Date.parse(approval.expires_at)
    );
  }

  // ── Telling the log, then the caller ──────────────────────────────────────

  async function announce(record: Evaluation): Promise<void> {
    const { chosen, fresh, action, policy_version, rules, decision, approval } = record;
    await emit({
      actor: "guardian",
      type: "guardian.requoted",
      payload: {
        quote_id: chosen.quote_id,
        original: {
          price: chosen.price,
          availability: chosen.availability,
          fetched_at: chosen.fetched_at,
        },
        fresh,
      },
    });
    await emit({
      actor: "guardian",
      type: "guardian.evaluated",
      payload: {
        action,
        policy_version,
        rules,
        verdict: decision,
        approval_id: approval?.approval_id ?? null,
      },
    });
  }

  function answerFrom(record: Evaluation): Answer {
    const { record_id: evaluation_id, decision, rules, expires_at } = record;
    const { amount } = record.action;
    if (decision === "allow" && expires_at) {
      return { decision, evaluation_id, amount, expires_at };
    }
    // Name the rule that decided it, not another that also had something to say.
    const cause = rules.find(
      (r) => r.verdict === (decision === "needs_approval" ? "needs_approval" : "fail"),
    );
    if (decision === "needs_approval" && cause) {
      return { decision, evaluation_id, amount, rule: cause.rule, reason: cause.detail };
    }
    return { decision: "deny", rule: cause?.rule ?? null, reason: cause?.detail ?? "not allowed" };
  }

  // ── After an `allow` ──────────────────────────────────────────────────────

  function settle(evaluationId: string, outcome: Outcome): Used {
    return attempt(() => {
      const { evaluation, used, settled } = history(evaluationId);
      if (settled) return "this has already been settled";
      if (outcome.status !== "released" && !used) return "this permission was never used";
      store.append({
        ...stamp(evaluation.run_id),
        kind: "settlement",
        evaluation_id: evaluationId,
        outcome,
      });
      return null;
    });
  }

  function history(evaluationId: string) {
    const records = store.records();
    const evaluation = records.find(
      (r): r is Evaluation => r.kind === "evaluation" && r.record_id === evaluationId,
    );
    if (evaluation?.decision !== "allow") throw new Error("nothing was allowed under this id");
    const later = (kind: AuditRecord["kind"]) =>
      records.some(
        (r) => r.kind === kind && "evaluation_id" in r && r.evaluation_id === evaluationId,
      );
    return { evaluation, used: later("redemption"), settled: later("settlement") };
  }

  // Runs a check-then-write as one step. A string is the reason it was refused.
  function attempt(fn: () => string | null): Used {
    try {
      const reason = store.transaction(fn);
      return reason === null ? { ok: true } : { ok: false, reason };
    } catch (err) {
      return { ok: false, reason: message(err) };
    }
  }

  function stamp(run_id: string, at = now()) {
    return { record_id: newId(), run_id, ts: at.toISOString() };
  }
}
