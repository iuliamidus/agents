import type { AuditRecord } from "@openhouse/schema";

/**
 * Where audit records live. There is no update and no delete.
 *
 * Synchronous on purpose: checking a budget and setting money aside must happen
 * as one step, and `transaction` is what makes them one. SQLite gives us that
 * across processes; the memory store gets it from there being only one thread.
 */
export interface AuditStore {
  append(record: AuditRecord): void;
  records(filter?: { run_id?: string }): AuditRecord[];
  transaction<T>(fn: () => T): T;
}

export function createMemoryStore(): AuditStore {
  let log: AuditRecord[] = [];
  return {
    append(record) {
      if (log.some((r) => r.record_id === record.record_id)) {
        throw new Error(`audit record ${record.record_id} already exists`);
      }
      // Copied on the way in and out, so nobody holds a reference to history.
      log.push(structuredClone(record));
    },
    records(filter) {
      const wanted = filter?.run_id;
      return structuredClone(wanted ? log.filter((r) => r.run_id === wanted) : log);
    },
    transaction(fn) {
      const before = [...log];
      try {
        return fn();
      } catch (err) {
        log = before;
        throw err;
      }
    },
  };
}

type Evaluation = Extract<AuditRecord, { kind: "evaluation" }>;

const allowed = (records: AuditRecord[]) =>
  records.filter((r): r is Evaluation => r.kind === "evaluation" && r.decision === "allow");

export const hasLapsed = (e: Evaluation, now: Date) =>
  e.expires_at === null || now.getTime() >= Date.parse(e.expires_at);

/**
 * What a run has spent or set aside, in minor units. Worked out from the records,
 * so there is no separate total that could disagree with them.
 */
export function spentByRun(records: AuditRecord[], runId: string, now: Date): number {
  const used = new Set<string>();
  const released = new Set<string>();
  for (const r of records) {
    if (r.kind === "redemption") used.add(r.evaluation_id);
    if (r.kind === "settlement" && r.outcome.status === "released") released.add(r.evaluation_id);
  }
  return (
    allowed(records)
      .filter((e) => e.run_id === runId && !released.has(e.record_id))
      // Used but not settled still counts: the payment may well have gone through.
      .filter((e) => used.has(e.record_id) || !hasLapsed(e, now))
      .reduce((sum, e) => sum + e.action.amount.amount_minor, 0)
  );
}

/** Checkouts allowed since a moment, across every run. */
export function checkoutsSince(records: AuditRecord[], since: Date): number {
  return allowed(records).filter((e) => Date.parse(e.ts) > since.getTime()).length;
}
