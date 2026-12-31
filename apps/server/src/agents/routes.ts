// Run endpoints: start a run, read it back, and tail its event stream.
//
// The SSE stream and the console read the *same* events from the *same* table —
// the two-renderer rule from docs/architecture.md applies to this boundary too.
// Nothing is streamed that is not also persisted.

import { Exercise, Region, RunMode, Shopper } from "@openhouse/schema";
import { desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import type { Db } from "../db.js";
import { runs } from "../db/schema.js";
import { PLANTED_URL, TRICK_SHOP, fooledLlm, trickShopIntro } from "../exercises/trick-shop.js";
import type { PaymentHandler } from "../payments/handler.js";
import type { LiveSources } from "../sources/index.js";
import { AnswerRequest, createAnswerer } from "./answer.js";
import type { LlmClient } from "./llm.js";
import { loadEvents } from "./log.js";
import { type RunDeps, startRun } from "./run.js";
import type { TokenSource } from "./tokens.js";

const CreateRunRequest = z.object({
  brief: z.string().min(3).max(500),
  region: Region.default("uk"),
  // The default is the ending where nothing is paid.
  mode: RunMode.default("human"),
  shopper: Shopper.nullable().default(null),
});

export function createRunRoutes(
  db: Db,
  llm: LlmClient | null,
  payments: PaymentHandler,
  tokens: TokenSource,
  sources: LiveSources,
  approverPasscode: string | null,
): Hono {
  const app = new Hono();
  const base = {
    db,
    payments,
    tokens,
    sources,
    // Without a passcode a yes would prove nothing, so nobody is asked.
    askPeople: approverPasscode !== null,
  };
  const deps: RunDeps | null = llm && { ...base, llm };
  const answer = deps && approverPasscode ? createAnswerer(deps, approverPasscode) : null;

  app.post("/runs", async (c) => {
    if (!deps) {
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
    const { brief, region, mode, shopper } = parsed.data;

    // The id is minted here so the response can carry it immediately: a run
    // takes tens of seconds, and the client watches the event stream rather
    // than holding a request open for the duration.
    const runId = `run_${crypto.randomUUID()}`;
    void startRun({ ...deps, brief, region, mode, shopper, runId }).catch((err) => {
      // startRun records its own failures as run.blocked events; this only
      // catches a failure to even start one, which must not become an
      // unhandled rejection that takes the process down.
      console.error(`run ${runId} failed to start:`, err);
    });

    return c.json({ run_id: runId }, 202);
  });

  app.get("/exercises/trick-shop", (c) =>
    c.json({ ...trickShopIntro(), real_agents: llm !== null }),
  );

  // Agents scripted to be fooled need no model, so this works without a key.
  app.post("/exercises/trick-shop", async (c) => {
    const parsed = Exercise.pick({ agents: true }).safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return c.json(
        { error: `say which agents: ${Exercise.shape.agents.options.join(", ")}` },
        400,
      );
    const { agents } = parsed.data;
    if (agents !== "fooled" && !llm) {
      return c.json({ error: "Real agents need ANTHROPIC_API_KEY. The fooled ones don’t." }, 503);
    }
    const runId = `run_${crypto.randomUUID()}`;
    void startRun({
      ...base,
      llm: llm ?? fooledLlm,
      ...TRICK_SHOP,
      exercise: { id: "trick_shop", agents, planted_url: PLANTED_URL },
      runId,
    }).catch((err) => console.error(`run ${runId} failed to start:`, err));
    return c.json({ run_id: runId }, 202);
  });

  // A person's answer. The body holds a passcode, so nothing here may log or repeat it.
  app.post("/runs/:id/approval", async (c) => {
    if (!answer) {
      return c.json({ error: "Approvals are off. Set APPROVER_PASSCODE to turn them on." }, 503);
    }
    const parsed = AnswerRequest.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid request" }, 400);
    const id = c.req.param("id");
    const { status, error, work } = await answer(id, parsed.data);
    work?.catch((err) => console.error(`run ${id} failed to carry on:`, err));
    return c.json(error ? { error } : { accepted: true }, status);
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
        const finished = !["running", "waiting"].includes(statusOf() ?? "");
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
