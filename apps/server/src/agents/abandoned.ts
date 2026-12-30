// Closing runs whose process died. A run lives in one process, so a crash or a
// restart leaves it marked `running` with nobody working on it, and a trail that
// just stops. It gets an ending that says what happened.

import { and, eq, max } from "drizzle-orm";
import type { Db } from "../db.js";
import { events, runs } from "../db/schema.js";
import { createEmitter } from "./emit.js";

// Judged by silence, not by "the server has just started": another process, such
// as the command line, may be part-way through a run. The longest quiet stretch
// in a healthy run is one model call. A run waiting for a person isn't `running`,
// so it is never one of these: `answer.ts` ends those.
export const IDLE_MS = 15 * 60_000;

export async function closeAbandonedRuns(db: Db, now = Date.now()): Promise<string[]> {
  const closed: string[] = [];
  for (const run of db.select().from(runs).where(eq(runs.status, "running")).all()) {
    const last = db
      .select({ ts: max(events.ts), seq: max(events.seq) })
      .from(events)
      .where(eq(events.runId, run.id))
      .get();
    if (now - Date.parse(last?.ts ?? run.updatedAt) < IDLE_MS) continue;

    // Only if it is still running: its own process may have finished it since.
    const claimed = db
      .update(runs)
      .set({ status: "failed", updatedAt: new Date(now).toISOString() })
      .where(and(eq(runs.id, run.id), eq(runs.status, "running")))
      .run();
    if (claimed.changes === 0) continue;

    await createEmitter(db, run.id, undefined, (last?.seq ?? -1) + 1).emit({
      actor: "system",
      type: "run.blocked",
      payload: {
        reason: "the run was interrupted and never finished",
        blocked_by: "error",
        rule: null,
      },
    });
    closed.push(run.id);
  }
  return closed;
}
