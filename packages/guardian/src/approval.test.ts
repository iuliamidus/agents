import { describe, expect, it } from "vitest";
import {
  MINUTE,
  aQuote,
  aRequest,
  anApproval,
  freshAt,
  gbp,
  later,
  setup,
} from "./__fixtures__/request.js";

// £120: over the £100 line, so it needs a person.
const chosen = aQuote(12000);
const withApproval = (over: Parameters<typeof anApproval>[0] = {}) =>
  aRequest({ chosen, approval: anApproval(over) });

describe("an approval", () => {
  it("lets through what it was given for, and the trail names it", async () => {
    const { guardian, events, store } = setup();
    expect((await guardian.evaluate(withApproval())).decision).toBe("allow");
    const evaluated = events.find((e) => e.type === "guardian.evaluated");
    expect(evaluated?.payload).toMatchObject({ verdict: "allow", approval_id: "ap1" });
    // The rule still says what it found. The approval is why that was accepted.
    expect(evaluated?.payload.rules).toContainEqual(
      expect.objectContaining({ rule: "approval_threshold", verdict: "needs_approval" }),
    );
    expect(store.records()[0]).toMatchObject({ approval: { approver: "test person" } });
  });

  it("isn't named when it wasn't needed", async () => {
    const { guardian, events } = setup();
    await guardian.evaluate(aRequest({ approval: anApproval() }));
    const evaluated = events.find((e) => e.type === "guardian.evaluated");
    expect(evaluated?.payload).toMatchObject({ verdict: "allow", approval_id: null });
  });

  it.each([
    ["another quote", { quote_id: "q2" }],
    ["fewer items", { quantity: 1, max_amount: gbp(99999) }, 2],
    ["a lower amount", { max_amount: gbp(11999) }],
    [
      "the same number in another currency",
      { max_amount: { amount_minor: 12000, currency: "USD" } },
    ],
    ["a time that has passed", { expires_at: later(0).toISOString() }],
  ] as Array<[string, Parameters<typeof anApproval>[0], number?]>)(
    "given for %s doesn't count",
    async (_, over, quantity = 1) => {
      const { guardian } = setup();
      // £60 each when there are two, so the total is the same £120.
      const request = {
        ...withApproval(over),
        chosen: aQuote(12000 / quantity),
        requested: { quote_id: "q1", quantity },
        agreed_quantity: quantity,
      };
      expect((await guardian.evaluate(request)).decision).toBe("needs_approval");
    },
  );

  it("works for one purchase", async () => {
    const { guardian, world } = setup();
    expect((await guardian.evaluate(withApproval())).decision).toBe("allow");
    // Long enough that the first is no longer holding any budget.
    world.now = later(5 * MINUTE);
    expect((await guardian.evaluate(withApproval())).decision).toBe("needs_approval");
  });

  it("never overrides a rule that failed", async () => {
    const { guardian } = setup();
    const knife = aQuote(12000, { title: "Knife" });
    const answer = await guardian.evaluate({ ...withApproval(), chosen: knife });
    expect(answer).toMatchObject({ decision: "deny", rule: "category_rules" });
  });

  it("doesn't skip the second price check", async () => {
    const { guardian, world } = setup();
    world.requote = async () => freshAt(12601);
    const answer = await guardian.evaluate(withApproval({ max_amount: gbp(14000) }));
    expect(answer).toMatchObject({ decision: "deny", rule: "stale_quote_guard" });
  });
});
