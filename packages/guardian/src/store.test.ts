import type { AuditRecord } from "@openhouse/schema";
import { describe, expect, it } from "vitest";
import { MINUTE, NOW, aRequest, gbp, later, setup } from "./__fixtures__/request.js";
import { checkoutsSince, createMemoryStore, spentByRun } from "./store.js";

const refusal: AuditRecord = {
  kind: "refusal",
  record_id: "a1",
  run_id: "r1",
  ts: NOW.toISOString(),
  requested_quote_id: "q9",
  requested_quantity: 1,
  reason: "not the quote that was decided on",
};

describe("the memory store", () => {
  it("only adds and reads", () => {
    const store = createMemoryStore();
    store.append(refusal);
    store.append({ ...refusal, record_id: "a2", run_id: "r2" });
    expect(store.records().map((r) => r.record_id)).toEqual(["a1", "a2"]);
    expect(store.records({ run_id: "r2" }).map((r) => r.record_id)).toEqual(["a2"]);
    expect(Object.keys(store).sort()).toEqual(["append", "records", "transaction"]);
  });

  it("can't be changed through a record it was given, or gave out", () => {
    const store = createMemoryStore();
    const mine = { ...refusal };
    store.append(mine);
    mine.reason = "edited";
    for (const r of store.records()) (r as typeof refusal).reason = "edited";
    store.records().pop();
    expect(store.records()).toEqual([refusal]);
  });

  it("won't take a second record under the same id", () => {
    const store = createMemoryStore();
    store.append(refusal);
    expect(() => store.append({ ...refusal, reason: "other" })).toThrow(/a1/);
    expect(store.records()).toEqual([refusal]);
  });

  it("keeps nothing from a transaction that failed", () => {
    const store = createMemoryStore();
    expect(() =>
      store.transaction(() => {
        store.append(refusal);
        throw new Error("stop");
      }),
    ).toThrow("stop");
    expect(store.records()).toEqual([]);
  });
});

// Driven through a real Guardian, so the totals are tested on the records it writes.
describe("what has been spent", () => {
  const allowed = async () => {
    const s = setup();
    const answer = await s.guardian.evaluate(aRequest());
    if (answer.decision !== "allow") throw new Error(`expected allow, got ${answer.decision}`);
    const spent = (at = NOW) => spentByRun(s.store.records(), "r1", at);
    const use = () =>
      s.guardian.redeem(answer.evaluation_id, { quote_id: "q1", quantity: 1, amount: gbp(4000) });
    return { ...s, id: answer.evaluation_id, spent, use };
  };

  it("sets the money aside as soon as it is allowed, for that run only", async () => {
    const { spent, store } = await allowed();
    expect(spent()).toBe(4000);
    expect(spentByRun(store.records(), "r2", NOW)).toBe(0);
  });

  it("frees it if the permission is never used", async () => {
    const { spent } = await allowed();
    expect(spent(later(3 * MINUTE))).toBe(0);
  });

  it("counts it once, and for good, when paid", async () => {
    const { spent, use, guardian, id } = await allowed();
    expect(use()).toEqual({ ok: true });
    guardian.settle(id, { status: "paid", rail: "acp", payment_id: "pi_1" });
    expect(spent(later(600 * MINUTE))).toBe(4000);
  });

  it("keeps it set aside while a payment's result is unknown", async () => {
    const { spent, use } = await allowed();
    use();
    expect(spent(later(600 * MINUTE))).toBe(4000);
  });

  it("gives it back when the payment failed", async () => {
    const { spent, use, guardian, id } = await allowed();
    use();
    guardian.settle(id, { status: "released", reason: "card declined" });
    expect(spent()).toBe(0);
  });

  it("ignores requests that were denied", async () => {
    const { guardian, store } = setup();
    const answer = await guardian.evaluate(aRequest({ brief: { text: "x", budget: gbp(1) } }));
    expect(answer.decision).toBe("deny");
    expect(spentByRun(store.records(), "r1", NOW)).toBe(0);
    expect(checkoutsSince(store.records(), later(-MINUTE))).toBe(0);
  });

  it("counts a checkout until it is older than the window", async () => {
    const { store } = await allowed();
    expect(checkoutsSince(store.records(), later(-MINUTE))).toBe(1);
    expect(checkoutsSince(store.records(), later(MINUTE))).toBe(0);
  });
});
