import { describe, expect, it } from "vitest";
import { Policy } from "./policy";

const policy = {
  version: "1",
  currency: "GBP",
  per_transaction_cap: 15000,
  session_budget: 20000,
  velocity: { max_checkouts: 5, window_minutes: 60 },
  allowed_merchant_domains: ["shop.example"],
  blocked_categories: [],
  blocked_terms: [],
  notify_above: 5000,
  approval_above: 10000,
  max_price_move_percent: 5,
  unverified_shop: { human: "warn", sandbox: "needs_approval" },
};

describe("Policy", () => {
  it("accepts a complete policy", () => {
    expect(Policy.safeParse(policy).success).toBe(true);
  });

  it("rejects a missing limit, whichever it is", () => {
    for (const key of Object.keys(policy)) {
      expect(Policy.safeParse({ ...policy, [key]: undefined }).success, key).toBe(false);
    }
  });

  it.each([
    ["a misspelt field", { per_transacton_cap: 1 }],
    ["a misspelt nested field", { velocity: { max_checkouts: 5, window_minutes: 60, per: 1 } }],
    ["a negative limit", { session_budget: -1 }],
    ["a limit in pounds and pence", { per_transaction_cap: 150.5 }],
    ["a blank blocked term", { blocked_terms: [" "] }],
    ["a blocked term that could never match", { blocked_terms: ["!!!"] }],
    ["a URL where a domain belongs", { allowed_merchant_domains: ["https://shop.example"] }],
    ["notifying above the point of asking", { notify_above: 10001 }],
  ])("rejects %s", (_, change) => {
    expect(Policy.safeParse({ ...policy, ...change }).success).toBe(false);
  });
});
