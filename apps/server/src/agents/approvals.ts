// Asking a person. The Guardian has said it needs one: write down exactly what they
// are being asked, and how long they have. `answer.ts` takes it from there.

import type { Answer } from "@openhouse/guardian";
import { sqliteAuditStore } from "../guardian/audit-store.js";
import type { AgentContext } from "./types.js";

/** How long a person has. Prices go stale, so not long; a refresh starts it again. */
export const ANSWER_MS = 3 * 60_000;

export type Question = Extract<Answer, { decision: "needs_approval" }>;

export async function askPerson(ctx: AgentContext, question: Question): Promise<void> {
  // From the Guardian's own record, so the question can't differ from what it checked.
  const record = sqliteAuditStore(ctx.db)
    .records({ run_id: ctx.state.runId })
    .find((r) => r.record_id === question.evaluation_id);
  if (record?.kind !== "evaluation") throw new Error("there is no record of this check");

  await ctx.emit({
    actor: "concierge",
    type: "approval.requested",
    payload: {
      approval_id: `apr_${crypto.randomUUID()}`,
      // Every reason, not only the first: someone who agrees should know to what.
      reason: record.rules
        .filter((r) => r.verdict === "needs_approval")
        .map((r) => r.detail)
        .join("; "),
      action: record.action,
      triggered_by: question.rule,
      channel: "dashboard",
      expires_at: new Date(Date.now() + ANSWER_MS).toISOString(),
    },
  });
  ctx.state.waiting = true;
}
