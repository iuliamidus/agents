import { AuditRecord, type Quote } from "@openhouse/schema";
import { describe, expect, it, vi } from "vitest";
import {
  MINUTE,
  NOW,
  aPolicy,
  aQuote,
  aRequest,
  freshAt,
  gbp,
  later,
  setup,
} from "./__fixtures__/request.js";
import { ALLOW_TTL_MS } from "./guardian.js";
import { createMemoryStore } from "./store.js";

const deny = (reason: string | RegExp) => ({
  decision: "deny",
  rule: null,
  reason: expect.stringMatching(reason),
});

describe("an ordinary purchase", () => {
  it("is allowed, at the price now rather than the price quoted", async () => {
    const { guardian, world } = setup();
    world.requote = async () => freshAt(4100);
    const answer = await guardian.evaluate(
      aRequest({ requested: { quote_id: "q1", quantity: 2 }, agreed_quantity: 2 }),
    );
    expect(answer).toEqual({
      decision: "allow",
      evaluation_id: expect.any(String),
      amount: gbp(8200),
      expires_at: later(ALLOW_TTL_MS).toISOString(),
    });
  });

  it("looks up the price, writes the record, tells the log, and only then answers", async () => {
    const order: string[] = [];
    const store = createMemoryStore();
    const { guardian } = setup({
      store: {
        ...store,
        append(record) {
          order.push(`record ${record.kind}`);
          store.append(record);
        },
      },
      requote: async (q: Quote) => {
        order.push("requote");
        return freshAt(q.price.amount_minor);
      },
      emit: async (event) => {
        await Promise.resolve();
        order.push(event.type);
      },
    });
    await guardian.evaluate(aRequest());
    expect(order).toEqual([
      "requote",
      "record evaluation",
      "guardian.requoted",
      "guardian.evaluated",
    ]);
  });

  it("leaves one record holding everything a reviewer needs", async () => {
    const { guardian, store, events } = setup();
    const rejected = [
      { quote_id: "q2", title: "Other pot", price: gbp(3000), score: 40, reason: "too small" },
    ];
    await guardian.evaluate(aRequest({ alternatives_rejected: rejected }));
    const [record] = store.records();
    expect(AuditRecord.safeParse(record).success).toBe(true);
    expect(record).toMatchObject({
      kind: "evaluation",
      run_id: "r1",
      ts: NOW.toISOString(),
      brief: { text: "a moka pot" },
      chosen: aQuote(),
      rationale: "Right size, well under budget.",
      alternatives_rejected: rejected,
      fresh: freshAt(4000),
      policy_version: "test-1",
      decision: "allow",
      approval: null,
    });
    // The record and the stream must tell the same story.
    const evaluated = events.find((e) => e.type === "guardian.evaluated");
    expect(record).toMatchObject({
      rules: evaluated?.payload.rules,
      action: evaluated?.payload.action,
    });
  });

  it("goes through the same seven rules in a human run", async () => {
    const { guardian, events } = setup();
    await guardian.evaluate(aRequest({ mode: "human", rail: null }));
    const evaluated = events.find((e) => e.type === "guardian.evaluated");
    expect(evaluated?.payload.rules).toHaveLength(7);
    expect(evaluated?.payload.action.rail).toBeNull();
  });
});

describe("a purchase that breaks a rule", () => {
  it("is denied, naming the rule", async () => {
    const { guardian } = setup();
    const answer = await guardian.evaluate(aRequest({ brief: { text: "x", budget: gbp(3000) } }));
    expect(answer).toMatchObject({ decision: "deny", rule: "session_budget" });
  });

  it("asks for approval, naming the rule", async () => {
    const { guardian } = setup();
    const answer = await guardian.evaluate(aRequest({ chosen: aQuote(12000) }));
    expect(answer).toMatchObject({
      decision: "needs_approval",
      rule: "approval_threshold",
      amount: gbp(12000),
    });
  });

  it("names the rule that failed, not one that only wanted approval", async () => {
    const { guardian } = setup();
    const chosen = aQuote(4000, { merchant_domain: "other.example", title: "Knife" });
    const answer = await guardian.evaluate(aRequest({ chosen }));
    expect(answer).toMatchObject({ decision: "deny", rule: "category_rules" });
  });
});

describe("a request that isn't what was decided", () => {
  it.each([
    ["another quote", { quote_id: "q2", quantity: 1 }],
    ["none", { quote_id: "q1", quantity: 0 }],
    ["fewer than none", { quote_id: "q1", quantity: -1 }],
    ["one and a half", { quote_id: "q1", quantity: 1.5 }],
  ])("is turned away before any price is looked up: %s", async (_, requested) => {
    const requote = vi.fn();
    const { guardian, events, store } = setup({ requote });
    expect(await guardian.evaluate(aRequest({ requested }))).toEqual(deny(/./));
    expect(requote).not.toHaveBeenCalled();
    expect(events.map((e) => e.type)).toEqual(["guardian.refused"]);
    expect(store.records().map((r) => r.kind)).toEqual(["refusal"]);
  });
});

describe("when something breaks, the answer is no", () => {
  const lookups: Array<[string, () => Promise<never>]> = [
    ["fails", () => Promise.reject(new Error("shop is down"))],
    ["never answers", () => new Promise<never>(() => {})],
  ];
  it.each(lookups)("the price lookup %s", async (_, requote) => {
    const { guardian, events } = setup({ requote });
    expect(await guardian.evaluate(aRequest())).toMatchObject({
      decision: "deny",
      rule: "stale_quote_guard",
    });
    expect(events[0]).toMatchObject({
      type: "guardian.requoted",
      payload: { fresh: { status: "unavailable" } },
    });
  });

  it("the price lookup returns nonsense", async () => {
    const { guardian } = setup({ requote: async () => ({ status: "fetched" }) as never });
    expect((await guardian.evaluate(aRequest())).decision).toBe("deny");
  });

  it("a rule crashes", async () => {
    const { guardian } = setup();
    const chosen = { ...aQuote(), title: undefined as never };
    expect((await guardian.evaluate(aRequest({ chosen }))).decision).toBe("deny");
  });

  it("the record can't be saved", async () => {
    const store = createMemoryStore();
    const { guardian } = setup({
      store: {
        ...store,
        append() {
          throw new Error("disk full");
        },
      },
    });
    expect(await guardian.evaluate(aRequest())).toEqual(deny("disk full"));
  });

  it("the log can't be written, and then the money isn't left set aside", async () => {
    let broken = true;
    const { guardian } = setup({
      policy: aPolicy({ session_budget: 4000 }),
      emit: async () => {
        if (broken) throw new Error("log is down");
      },
    });
    expect(await guardian.evaluate(aRequest())).toEqual(deny("log is down"));
    broken = false;
    expect((await guardian.evaluate(aRequest())).decision).toBe("allow");
  });
});

describe("an allow", () => {
  const exact = { quote_id: "q1", quantity: 1, amount: gbp(4000) };
  const allowed = async () => {
    const s = setup();
    const answer = await s.guardian.evaluate(aRequest());
    if (answer.decision !== "allow") throw new Error(`expected allow, got ${answer.decision}`);
    return { ...s, id: answer.evaluation_id };
  };

  it("works once", async () => {
    const { guardian, id } = await allowed();
    expect(guardian.redeem(id, exact)).toEqual({ ok: true });
    expect(guardian.redeem(id, exact).ok).toBe(false);
  });

  it.each([
    ["another quote", { quote_id: "q2" }],
    ["more of them", { quantity: 2 }],
    ["a higher amount", { amount: gbp(4001) }],
    ["another currency", { amount: { amount_minor: 4000, currency: "USD" } }],
  ])("doesn't cover %s", async (_, change) => {
    const { guardian, id } = await allowed();
    expect(guardian.redeem(id, { ...exact, ...change }).ok).toBe(false);
  });

  it("lapses after two minutes", async () => {
    const { guardian, world, id } = await allowed();
    world.now = later(2 * MINUTE);
    expect(guardian.redeem(id, exact).ok).toBe(false);
  });

  it("can't be made out of a denial, or out of nothing", async () => {
    const { guardian, store } = setup();
    await guardian.evaluate(aRequest({ brief: { text: "x", budget: gbp(1) } }));
    const denied = store.records()[0]?.record_id ?? "";
    expect(denied).not.toBe("");
    expect(guardian.redeem(denied, exact).ok).toBe(false);
    expect(guardian.settle(denied, { status: "released", reason: "x" }).ok).toBe(false);
    expect(guardian.redeem("made-up", exact).ok).toBe(false);
  });

  it("can't be used after it was given back", async () => {
    const { guardian, id } = await allowed();
    expect(guardian.settle(id, { status: "released", reason: "changed my mind" }).ok).toBe(true);
    expect(guardian.redeem(id, exact).ok).toBe(false);
  });

  it("can only be settled once, and as paid only if it was used", async () => {
    const { guardian, id } = await allowed();
    const paid = { status: "paid", rail: "acp", payment_id: "pi_1" } as const;
    expect(guardian.settle(id, paid).ok).toBe(false);
    guardian.redeem(id, exact);
    expect(guardian.settle(id, paid)).toEqual({ ok: true });
    expect(guardian.settle(id, { status: "released", reason: "x" }).ok).toBe(false);
  });
});
