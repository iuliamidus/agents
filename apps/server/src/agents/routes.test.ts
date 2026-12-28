import { expect, it } from "vitest";
import { createApp } from "../app.js";
import { createInMemoryDb } from "../db.js";
import { events, runs } from "../db/schema.js";

// Skipping an unreadable event is fine; hiding that one was skipped is not.
it("says when a stored run has events it can no longer read", async () => {
  const db = createInMemoryDb();
  const ts = "2026-09-05T10:00:00.000Z";
  db.insert(runs)
    .values({ id: "r1", brief: "x", status: "completed", createdAt: ts, updatedAt: ts })
    .run();
  const row = { runId: "r1", ts, actor: "system" };
  db.insert(events)
    .values([
      {
        ...row,
        id: "e0",
        seq: 0,
        type: "run.blocked",
        payloadJson: JSON.stringify({ reason: "x", blocked_by: "error", rule: null }),
      },
      { ...row, id: "e1", seq: 1, type: "run.completed", payloadJson: '{"product_id":"old"}' },
    ])
    .run();

  const res = await createApp({ db }).request("/runs/r1");
  const body = (await res.json()) as { events: unknown[]; unreadable_events: number };
  expect(body.events).toHaveLength(1);
  expect(body.unreadable_events).toBe(1);
});
