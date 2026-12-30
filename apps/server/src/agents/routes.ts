// Run endpoints: start a run, read it back, and tail its event stream.
//
// The SSE stream and the console read the *same* events from the *same* table —
// the two-renderer rule from docs/architecture.md applies to this boundary too.
// Nothing is streamed that is not also persisted.

import { type Event, Region, RunMode, validateEvent } from "@openhouse/schema";
import { and, desc, eq, gt } from "drizzle-orm";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import type { Db } from "../db.js";
import { events, runs } from "../db/schema.js";
import type { PaymentHandler } from "../payments/handler.js";
import type { LiveSources } from "../sources/index.js";
import type { LlmClient } from "./llm.js";
import { startRun } from "./run.js";
import type { TokenSource } from "./tokens.js";

const CreateRunRequest = z.object({
  brief: z.string().min(3).max(500),
  region: Region.default("uk"),
  // The default is the ending where nothing is paid.
  mode: RunMode.default("human"),
});

// Read a run's persisted events in order. `seq` is the ordinal, so ordering never
// depends on timestamps.
//
// A stored event that no longer validates means the schema moved under an old
// run. It is skipped, because a partly readable trail beats an unreadable one,
// but it is counted: a trail with a hole in it must not look complete.
function loadEvents(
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

export function createRunRoutes(
  db: Db,
  llm: LlmClient | null,
  payments: PaymentHandler,
  tokens: TokenSource,
  sources: LiveSources,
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
    const { brief, region, mode } = parsed.data;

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
      mode,
      runId,
      sources,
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

  // The stream is the log, read forwards: whatever is new since the last look,
  // until the run is over. There is no separate live channel to fall out of step
  // with it, so a viewer who connects late, or while events are being written, or
  // from another process, misses nothing. Both renderers depend on this.
  app.get("/runs/:id/events", (c) => {
    const id = c.req.param("id");
    const statusOf = () => db.select().from(runs).where(eq(runs.id, id)).get()?.status;
    if (!statusOf()) return c.json({ error: "not found" }, 404);

    const res = streamSSE(c, async (stream) => {
      let seen = -1;
      while (!stream.aborted) {
        // Status before events. The other way round, a run that finished between
        // the two reads would lose its last events.
        const finished = statusOf() !== "running";
        const next = loadEvents(db, id, seen);
        for (const event of next.events) {
          await stream.writeSSE({ event: event.type, data: JSON.stringify(event) });
        }
        seen = next.lastSeq;
        if (finished) return;
        await stream.sleep(250);
      }
    });
    // `no-transform` stops proxies compressing the stream. A compressor waits for
    // enough data to be worth sending, so a live run would arrive in late bursts.
    res.headers.set("cache-control", "no-cache, no-transform");
    return res;
  });

  return app;
}
