// Run endpoints: start a run, read it back, and tail its event stream.
//
// The SSE stream and the console read the *same* events from the *same* table —
// the two-renderer rule from docs/architecture.md applies to this boundary too.
// Nothing is streamed that is not also persisted.

import { type Event, Region, validateEvent } from "@openhouse/schema";
import { desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import type { Db } from "../db.js";
import { events, runs } from "../db/schema.js";
import type { PaymentHandler } from "../payments/handler.js";
import type { DiscoveryDeps } from "./discover.js";
import type { LlmClient } from "./llm.js";
import { startRun } from "./run.js";
import type { TokenSource } from "./tokens.js";

const CreateRunRequest = z.object({
  brief: z.string().min(3).max(500),
  region: Region.default("uk"),
  // Opt-in per run rather than a server-wide setting: whether to reach outside
  // the declared catalogue is a property of the request, not the deployment.
  discover: z.boolean().default(false),
});

// In-process fan-out. One entry per run currently being watched; a run with no
// listeners simply has none. Deliberately not a queue or a broker — the events
// are already durable in SQLite, and this only shortens the wait for a live
// viewer (CLAUDE.md rule 3 bans Redis for exactly this temptation).
type Subscriber = (event: Event) => void;
const subscribers = new Map<string, Set<Subscriber>>();

function publish(runId: string, event: Event): void {
  for (const fn of subscribers.get(runId) ?? []) fn(event);
}

function subscribe(runId: string, fn: Subscriber): () => void {
  const set = subscribers.get(runId) ?? new Set();
  set.add(fn);
  subscribers.set(runId, set);
  return () => {
    set.delete(fn);
    if (set.size === 0) subscribers.delete(runId);
  };
}

// Read a run's persisted events in order. `seq` is the ordinal, so ordering never
// depends on timestamps.
//
// A stored event that no longer validates means the schema moved under an old
// run. It is skipped, because a partly readable trail beats an unreadable one,
// but it is counted: a trail with a hole in it must not look complete.
function loadEvents(db: Db, runId: string): { events: Event[]; unreadable: number } {
  let unreadable = 0;
  const readable = db
    .select()
    .from(events)
    .where(eq(events.runId, runId))
    .orderBy(events.seq)
    .all()
    .flatMap((row) => {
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
  return { events: readable, unreadable };
}

export function createRunRoutes(
  db: Db,
  llm: LlmClient | null,
  payments: PaymentHandler,
  tokens: TokenSource,
  discovery?: DiscoveryDeps,
): Hono {
  const app = new Hono();

  app.post("/runs", async (c) => {
    if (!llm) {
      // Unlike tracing, there is no meaningful degraded mode for an agent run.
      return c.json(
        { error: "ANTHROPIC_API_KEY is not configured; agent runs are unavailable" },
        503,
      );
    }

    const parsed = CreateRunRequest.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: "invalid request", detail: parsed.error.message }, 400);
    }
    const { brief, region, discover } = parsed.data;

    // The id is minted here so the response can carry it immediately: a run
    // takes tens of seconds, and the client watches the event stream rather
    // than holding a request open for the duration.
    const runId = `run_${crypto.randomUUID()}`;
    void startRun({
      db,
      llm,
      payments,
      tokens,
      brief,
      region,
      runId,
      ...(discover && discovery ? { discovery } : {}),
      listener: (event) => publish(event.run_id, event),
    }).catch((err) => {
      // startRun records its own failures as run.blocked events; this only
      // catches a failure to even start one, which must not become an
      // unhandled rejection that takes the process down.
      console.error(`run ${runId} failed to start:`, err);
    });

    return c.json({ run_id: runId }, 202);
  });

  app.get("/runs", (c) => {
    const rows = db.select().from(runs).orderBy(desc(runs.createdAt)).limit(50).all();
    return c.json({ runs: rows });
  });

  app.get("/runs/:id", (c) => {
    const id = c.req.param("id");
    const run = db.select().from(runs).where(eq(runs.id, id)).get();
    if (!run) return c.json({ error: "not found" }, 404);
    const { events, unreadable } = loadEvents(db, id);
    return c.json({ run, events, unreadable_events: unreadable });
  });

  app.get("/runs/:id/events", (c) => {
    const id = c.req.param("id");
    return streamSSE(c, async (stream) => {
      // Replay what already happened before subscribing, so a client that
      // connects late still sees the whole run. Both renderers depend on this:
      // a trail you can only watch live is not a trail.
      const seen = new Set<number>();
      for (const event of loadEvents(db, id).events) {
        seen.add(event.seq);
        await stream.writeSSE({ event: event.type, data: JSON.stringify(event) });
      }

      const queue: Event[] = [];
      const unsubscribe = subscribe(id, (event) => queue.push(event));
      try {
        while (!stream.aborted) {
          const next = queue.shift();
          if (next) {
            if (!seen.has(next.seq)) {
              seen.add(next.seq);
              await stream.writeSSE({ event: next.type, data: JSON.stringify(next) });
            }
            continue;
          }
          const run = db.select().from(runs).where(eq(runs.id, id)).get();
          if (run && run.status !== "running") return;
          await stream.sleep(250);
        }
      } finally {
        unsubscribe();
      }
    });
  });

  return app;
}
