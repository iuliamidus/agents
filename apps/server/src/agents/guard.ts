// The only way a payment tool can reach the Treasurer.
//
//   evaluate  →  the tool runs  →  settle
//
// The Treasurer never learns this exists: it calls a tool, and the tool works or it
// doesn't. An agent that can't see the gateway can't be talked out of using it.
//
// Two things keep a new tool from going around it. `runTreasurer` only accepts
// `GuardedTool`, which nothing but `guardTools` makes, so forgetting is a type
// error. And a tool takes its amount from `ctx.state.permit`, so without the
// Guardian there is nothing to pay.

import type { CheckoutRequest, Guardian } from "@openhouse/guardian";
import type { GuardianRule, Money, RunMode } from "@openhouse/schema";
import type { Question } from "./approvals.js";
import type { AgentContext, Tool } from "./types.js";

/**
 * How many a run is for. A brief can't ask for more yet. When it can, this has to
 * come from the shopper's words, and never from an agent.
 */
export const AGREED_QUANTITY = 1;

/** A tool that opens, pays for or hands over a purchase. Its handler relies on a permit. */
export interface PaymentTool<I = unknown, O = unknown> extends Tool<I, O> {
  /** What this call asks to buy, or null if it acts on an earlier permission. */
  asksFor: ((input: I) => { quote_id: string; quantity: number }) | null;
  /** Whether this call finishes the purchase, and so uses the permission up. */
  finishes: boolean;
  /** Mistakes worth telling the model about before a permission is spent on them. */
  precheck?: (input: I, ctx: AgentContext) => void;
}

declare const guarded: unique symbol;
export type GuardedTool = Tool & { readonly [guarded]: true };

/** Thrown by a tool that failed and is certain no money moved. */
export class NothingSpent extends Error {}

/** Puts a question to a person. Null when there is no way to reach one. */
export type AskPerson = ((ctx: AgentContext, question: Question) => Promise<void>) | null;

export function guardTools(
  tools: PaymentTool[],
  guardian: Guardian,
  mode: RunMode,
  askPerson: AskPerson = null,
): GuardedTool[] {
  return tools.map((tool) => guard(tool, guardian, mode, askPerson) as GuardedTool);
}

function guard(tool: PaymentTool, guardian: Guardian, mode: RunMode, askPerson: AskPerson): Tool {
  return {
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema,
    async handler(input, ctx) {
      const { state } = ctx;
      // A no is final. Otherwise a model could ask again with smaller numbers until
      // it learned exactly what it can get away with.
      if (state.stopped) throw new Error(state.stopped.reason);
      if (state.waiting) throw new Error("waiting for a person to answer");
      tool.precheck?.(input, ctx);

      if (tool.asksFor) await ask(ctx, guardian, mode, askPerson, tool.asksFor(input));
      const permit = state.permit;
      if (!permit) throw new Error("refused: nothing has been approved");

      const release = (reason: string) => {
        note(guardian.settle(permit.evaluation_id, { status: "released", reason }));
        state.permit = null;
        state.checkout = null;
      };

      if (tool.finishes) {
        const used = guardian.redeem(permit.evaluation_id, permit);
        if (!used.ok) {
          release(used.reason);
          stop(ctx, used.reason, null);
        }
      }

      let output: unknown;
      try {
        output = await tool.handler(input, ctx);
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        if (!tool.finishes || err instanceof NothingSpent) {
          release(reason);
          throw err;
        }
        // It may have been paid. The money stays counted as spent, and nobody tries
        // again: a second attempt could be a second charge.
        state.permit = null;
        state.stopped = {
          reason: `it is not known whether this was paid: ${reason}`,
          blocked_by: "error",
          rule: null,
        };
        throw err;
      }

      if (tool.finishes) {
        const { ending } = state;
        if (!ending) throw new Error(`${tool.name} finished without saying how`);
        note(
          guardian.settle(
            permit.evaluation_id,
            ending.outcome === "purchased"
              ? { status: "paid", rail: ending.rail, payment_id: ending.paymentId }
              : { status: "handed_off" },
          ),
        );
        state.permit = null;
      }
      return output;
    },
  };
}

// Everything but `requested` comes from our own records of the run, never from the
// model.
export function checkoutRequest(
  { state }: AgentContext,
  mode: RunMode,
  requested: { quote_id: string; quantity: number },
): CheckoutRequest {
  const { chosen, reasons } = state;
  if (!chosen || !reasons) throw new Error("refused: nothing has been decided on");

  return {
    run_id: state.runId,
    mode,
    rail: mode === "human" ? null : "acp",
    requested,
    agreed_quantity: AGREED_QUANTITY,
    brief: { text: state.brief, budget: state.intent?.budget ?? null },
    chosen,
    ...reasons,
    store_check: state.storeCheck?.result ?? "unknown",
    approval: state.approval,
  };
}

async function ask(
  ctx: AgentContext,
  guardian: Guardian,
  mode: RunMode,
  askPerson: AskPerson,
  requested: { quote_id: string; quantity: number },
): Promise<void> {
  const { state } = ctx;
  const answer = await guardian.evaluate(checkoutRequest(ctx, mode, requested));

  switch (answer.decision) {
    case "allow":
      state.permit = {
        evaluation_id: answer.evaluation_id,
        amount: answer.amount,
        ...requested,
      };
      return;
    case "needs_approval":
      // They said yes, but not to this. Asking again could go round in circles.
      if (state.approval) {
        return stop(ctx, notCovered(state.approval.max_amount, answer.amount), answer.rule);
      }
      if (!askPerson) {
        return stop(ctx, `needs a person's approval: ${answer.reason}`, answer.rule);
      }
      await askPerson(ctx, answer);
      throw new Error("waiting for a person to answer");
    case "deny":
      return stop(ctx, answer.reason, answer.rule);
  }
}

const show = (m: Money) => `${(m.amount_minor / 100).toFixed(2)} ${m.currency}`;

const notCovered = (approved: Money, now: Money) =>
  show(approved) === show(now)
    ? "this isn't what the person said yes to"
    : `the person said yes to ${show(approved)}, and it now costs ${show(now)}`;

export function stop(ctx: AgentContext, reason: string, rule: GuardianRule | null): never {
  ctx.state.stopped = { reason, blocked_by: "guardian", rule };
  throw new Error(`refused: ${reason}`);
}

// By now the purchase has happened or failed, and throwing would misreport it. A
// permission that was used but never settled still counts as spent.
function note(result: ReturnType<Guardian["settle"]>): void {
  if (!result.ok) console.error(`the Guardian could not record an outcome: ${result.reason}`);
}
