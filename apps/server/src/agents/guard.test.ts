import { type Answer, type Guardian, createGuardian, createMemoryStore } from "@openhouse/guardian";
import { describe, expect, it } from "vitest";
import { createInMemoryDb } from "../db.js";
import { DEMO_POLICIES } from "../guardian/policies.js";
import { FakePaymentHandler } from "../payments/handler.js";
import { aListing } from "../sources/__fixtures__/listing.js";
import { createEmitter } from "./emit.js";
import { type PaymentTool, guardTools } from "./guard.js";
import { FakeTokenSource } from "./tokens.js";
import { checkoutTools } from "./tools/checkout.js";
import { handOffTools } from "./tools/handoff.js";
import type { AgentContext } from "./types.js";

const quote = { quote_id: "q1", ...aListing() };
const context = (): AgentContext => ({
  db: createInMemoryDb(),
  state: {
    runId: "r1",
    brief: "a jumper",
    shopper: null,
    exercise: null,
    intent: null,
    candidates: [quote],
    chosen: quote,
    reasons: { rationale: "warm", alternatives_rejected: [] },
    declineReason: null,
    checkout: null,
    storeCheck: { store_price: null, result: "match", detail: "", variant: null },
    ending: null,
    permit: null,
    stopped: null,
    waiting: false,
    approval: null,
  },
  emit: async () => {},
});
const everyTool: PaymentTool[] = [
  ...checkoutTools(new FakePaymentHandler(), new FakeTokenSource()),
  ...handOffTools(),
];
const argumentsFor: Record<string, object> = {
  create_checkout_session: { quote_id: "q1", quantity: 1 },
  complete_checkout_session: { checkout_session_id: "cs_1" },
  hand_off_checkout: { quote_id: "q1" },
};
const answers = (answer: Answer): Guardian => ({
  evaluate: async () => answer,
  redeem: () => ({ ok: false, reason: "not allowed" }),
  settle: () => ({ ok: true }),
});

describe("every payment tool", () => {
  // Fails when a tool is added, so that whoever adds it comes here.
  it("is on this list", () => {
    expect(everyTool.map((t) => t.name).sort()).toEqual(Object.keys(argumentsFor).sort());
  });

  it.each(everyTool.map((t) => [t.name, t] as const))(
    "%s does nothing when the Guardian says no",
    async (name, tool) => {
      const ctx = context();
      ctx.state.checkout = name.startsWith("complete")
        ? { sessionId: "cs_1", quoteId: "q1", quantity: 1, amount: quote.price }
        : null;
      let ran = false;
      const spy: PaymentTool = {
        ...tool,
        handler: async () => {
          ran = true;
        },
      };
      const no = answers({ decision: "deny", rule: "session_budget", reason: "too much" });
      const [guarded] = guardTools([spy], no, "sandbox");
      await expect(guarded?.handler(argumentsFor[name], ctx)).rejects.toThrow(/refused/);
      expect(ran).toBe(false);
    },
  );

  // Even called directly, going around the wrapper.
  it.each(everyTool.map((t) => [t.name, t] as const))(
    "%s has nothing to pay with unless something was approved",
    async (name, tool) => {
      await expect(tool.handler(argumentsFor[name], context())).rejects.toThrow(/approved/);
    },
  );
});

it("won't use a permission that has gone stale", async () => {
  let now = new Date();
  const guardian = createGuardian({
    policy: { ...DEMO_POLICIES.uk, allowed_merchant_domains: ["knitwear.example"] },
    store: createMemoryStore(),
    requote: async () => ({
      status: "fetched",
      price: quote.price,
      availability: "in_stock",
      fetched_at: now.toISOString(),
    }),
    emit: async () => {},
    now: () => now,
  });
  let paid = false;
  const steps: PaymentTool[] = everyTool.slice(0, 2).map((tool) => ({
    ...tool,
    precheck: undefined,
    handler: async () => {
      if (tool.finishes) paid = true;
    },
  }));
  const ctx = context();
  const [open, pay] = guardTools(steps, guardian, "sandbox");
  await open?.handler(argumentsFor.create_checkout_session, ctx);
  now = new Date(now.getTime() + 3 * 60_000);
  await expect(pay?.handler({}, ctx)).rejects.toThrow(/lapsed/);
  expect(paid).toBe(false);
  expect(ctx.state.stopped).toMatchObject({ blocked_by: "guardian" });
});

// The model picks the arguments, so each of these is something it could do.
describe("what the Treasurer can't do with a permission", () => {
  const permit = { evaluation_id: "e1", quote_id: "q1", quantity: 1, amount: quote.price };
  const open = { sessionId: "cs_1", quoteId: "q1", quantity: 1, amount: quote.price };
  const allow: Answer = { decision: "allow", expires_at: "", ...permit };
  const [create, complete] = guardTools(everyTool, answers(allow), "sandbox");

  it("open a second checkout while one is open", async () => {
    const ctx = context();
    Object.assign(ctx.state, { permit, checkout: open });
    await expect(create?.handler(argumentsFor.create_checkout_session, ctx)).rejects.toThrow(
      /already open/,
    );
  });

  it("pay for a session this run didn't open, and a slip doesn't cost the permission", async () => {
    const ctx = context();
    Object.assign(ctx.state, { permit, checkout: open });
    await expect(complete?.handler({ checkout_session_id: "cs_other" }, ctx)).rejects.toThrow(
      /not opened by this run/,
    );
    expect(ctx.state.permit).toEqual(permit);
  });

  it("ask again after a no, even in the same breath", async () => {
    let asked = 0;
    const guardian: Guardian = {
      ...answers(allow),
      evaluate: async () => {
        asked++;
        return { decision: "deny", rule: "session_budget", reason: "too much" };
      },
    };
    const [ask] = guardTools(everyTool, guardian, "sandbox");
    const ctx = context();
    for (const quantity of [10, 1]) {
      await expect(ask?.handler({ quote_id: "q1", quantity }, ctx)).rejects.toThrow(/too much/);
    }
    expect(asked).toBe(1);
  });

  it("open a session whose total isn't what was approved", async () => {
    const ctx = context();
    await createEmitter(ctx.db, "r1").emit({
      actor: "scout",
      type: "scout.candidate_added",
      payload: { quote: { ...quote, price: { amount_minor: 9900, currency: "GBP" } } },
    });
    ctx.state.permit = permit;
    const tool = everyTool.find((t) => t.name === "create_checkout_session");
    await expect(tool?.handler(argumentsFor.create_checkout_session, ctx)).rejects.toThrow(
      /not the amount that was approved/,
    );
  });
});
