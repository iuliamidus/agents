// Reading a run back from its events.

import { type Event, validateEvent } from "@openhouse/schema";
import { and, eq, gt } from "drizzle-orm";
import type { Db } from "../db.js";
import { events } from "../db/schema.js";

// Read a run's persisted events in order. `seq` is the ordinal, so ordering never
// depends on timestamps.
//
// A stored event that no longer validates means the schema moved under an old
// run. It is skipped, because a partly readable trail beats an unreadable one,
// but it is counted: a trail with a hole in it must not look complete.
export function loadEvents(
  db: Db,
  runId: string,
  afterSeq = -1,
): { events: Event[]; unreadable: number; lastSeq: number } {
  let unreadable = 0;
  const rows = db
    .select()
    .from(events)
    .where(and(eq(events.runId, runId), gt(events.seq, afterSeq)))
    .orderBy(events.seq)
    .all();
  const readable = rows.flatMap((row) => {
    const result = validateEvent({
      run_id: row.runId,
      seq: row.seq,
      ts: row.ts,
      actor: row.actor,
      type: row.type,
      payload: JSON.parse(row.payloadJson),
    });
    if (result.ok) return [result.event];
    unreadable++;
    return [];
  });
  if (unreadable > 0) {
    console.warn(`run ${runId}: ${unreadable} stored event(s) no longer match the schema`);
  }
  return { events: readable, unreadable, lastSeq: rows.at(-1)?.seq ?? afterSeq };
}
