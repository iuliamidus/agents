import { type Event, validateEvent } from "@openhouse/schema";
import type { Db } from "../db.js";
import { events } from "../db/schema.js";

// The one path an event takes: validate → persist → notify.
//
// Nothing else in the pipeline writes to the events table. That is what makes
// the trail trustworthy: an event cannot reach a renderer without also reaching
// the log, and it cannot reach the log without passing its Zod schema.
//
// Append-only by construction — this module has no update and no delete.

export type EventListener = (event: Event) => void;

export interface Emitter {
  emit(partial: Omit<Event, "run_id" | "seq" | "ts">): Promise<void>;
  /** Events recorded so far this run, in order. */
  recorded(): Event[];
}

export function createEmitter(
  db: Db,
  runId: string,
  listener?: EventListener,
  /** Where to continue from, when closing a run another process started. */
  firstSeq = 0,
): Emitter {
  // `seq` is assigned here and nowhere else. A single writer per run keeps it a
  // dense, gapless ordinal; the unique index on (run_id, seq) is the backstop.
  let seq = firstSeq;
  const recorded: Event[] = [];

  return {
    async emit(partial) {
      const candidate = {
        ...partial,
        run_id: runId,
        seq: seq++,
        ts: new Date().toISOString(),
      };

      // Validate before persisting, never after. An event that fails its schema
      // is a bug in the agent that produced it, and it must not enter the log —
      // a trail with one malformed record is not an audit trail.
      const result = validateEvent(candidate);
      if (!result.ok) {
        throw new Error(
          `refusing to record invalid ${String(partial.type)} event: ${result.error}`,
        );
      }
      const event = result.event;

      db.insert(events)
        .values({
          id: `evt_${crypto.randomUUID()}`,
          runId: event.run_id,
          seq: event.seq,
          ts: event.ts,
          actor: event.actor,
          type: event.type,
          payloadJson: JSON.stringify(event.payload),
        })
        .run();

      recorded.push(event);

      // Streaming is best-effort and last: a disconnected SSE client must never
      // fail the run or roll back a persisted event.
      try {
        listener?.(event);
      } catch {
        // Intentionally swallowed — see above.
      }
    },

    recorded() {
      return [...recorded];
    },
  };
}
