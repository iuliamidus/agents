import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { type Db, createInMemoryDb } from "../db.js";
import { events, runs } from "../db/schema.js";
import { IDLE_MS, closeAbandonedRuns } from "./abandoned.js";
import { createEmitter } from "./emit.js";

const ts = "2026-09-05T10:00:00.000Z";
let db: Db;
beforeEach(() => {
  db = createInMemoryDb();
});
const addRun = (status: string) =>
  db.insert(runs).values({ id: "r1", brief: "x", status, createdAt: ts, updatedAt: ts }).run();
const setStatus = (status: string) => db.update(runs).set({ status }).run();
const blocked = (reason: string) => ({
  actor: "system" as const,
  type: "run.blocked" as const,
  payload: { reason, blocked_by: "error" as const, rule: null },
});
const seqs = (body: string) => [...body.matchAll(/"seq":(\d+)/g)].map((m) => Number(m[1]));

// Skipping an unreadable event is fine; hiding that one was skipped is not.
it("says when a stored run has events it can no longer read", async () => {
  addRun("completed");
  await createEmitter(db, "r1").emit(blocked("x"));
  db.insert(events)
    .values({
      id: "e1",
      runId: "r1",
      seq: 1,
      ts,
      actor: "system",
      type: "run.completed",
      payloadJson: '{"product_id":"old"}',
    })
    .run();

  const res = await createApp({ db }).request("/runs/r1");
  const body = (await res.json()) as { events: unknown[]; unreadable_events: number };
  expect(body.events).toHaveLength(1);
  expect(body.unreadable_events).toBe(1);
});

describe("the event stream", () => {
  it("answers 404 for a run that doesn't exist, instead of waiting forever", async () => {
    expect((await createApp({ db }).request("/runs/nope/events")).status).toBe(404);
  });

  it("misses nothing written while a viewer is catching up, and then ends", async () => {
    addRun("running");
    const emitter = createEmitter(db, "r1");
    for (let i = 0; i < 20; i++) await emitter.emit(blocked(`${i}`));

    const res = await createApp({ db }).request("/runs/r1/events");
    // Otherwise the web app's proxy compresses the stream and holds events back.
    expect(res.headers.get("cache-control")).toContain("no-transform");
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    let body = "";
    let wrote = false;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      body += decoder.decode(value);
      if (!wrote) {
        wrote = true; // part-way through the replay
        for (let i = 20; i < 40; i++) await emitter.emit(blocked(`${i}`));
        setStatus("blocked");
      }
    }
    expect(seqs(body)).toEqual(Array.from({ length: 40 }, (_, i) => i));
  });
});

describe("closeAbandonedRuns", () => {
  const now = Date.parse(ts);

  it("gives a run that went silent an ending, after its last event", async () => {
    addRun("running");
    db.insert(events)
      .values({ id: "e", runId: "r1", seq: 4, ts, actor: "system", type: "x", payloadJson: "{}" })
      .run();
    expect(await closeAbandonedRuns(db, now + IDLE_MS)).toEqual(["r1"]);
    expect(db.select().from(runs).get()?.status).toBe("failed");
    expect(
      db
        .select()
        .from(events)
        .all()
        .map((e) => [e.seq, e.type]),
    ).toEqual([
      [4, "x"],
      [5, "run.blocked"],
    ]);
  });

  it("leaves alone a run that is still busy, or already over", async () => {
    addRun("running");
    expect(await closeAbandonedRuns(db, now + IDLE_MS - 1)).toEqual([]);
    setStatus("completed");
    expect(await closeAbandonedRuns(db, now + IDLE_MS * 9)).toEqual([]);
  });
});
