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
  throw new Error("not implemented");
}

/**
 * What a run has spent or set aside, in minor units. Worked out from the records,
 * so there is no separate total that could disagree with them.
 */
export function spentByRun(_records: AuditRecord[], _runId: string, _now: Date): number {
  throw new Error("not implemented");
}

/** Checkouts allowed since a moment, across every run. */
export function checkoutsSince(_records: AuditRecord[], _since: Date): number {
  throw new Error("not implemented");
}
