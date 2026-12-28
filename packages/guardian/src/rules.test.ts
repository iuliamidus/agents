import { GuardianRule, type RuleVerdict } from "@openhouse/schema";
import { describe, expect, it } from "vitest";
import { aPolicy, aQuote, freshAt, gbp } from "./__fixtures__/request.js";
import { type RuleInput, evaluateRules } from "./rules.js";

// A price now of `minor`, unchanged since the quote unless the test says so.
const input = (minor = 4000, over: Partial<RuleInput> = {}): RuleInput => ({
  policy: aPolicy(),
  mode: "sandbox",
  brief_budget: null,
  chosen: aQuote(minor),
  quantity: 1,
  fresh: freshAt(minor),
  store_check: "match",
  spent_minor: 0,
  recent_checkouts: 0,
  ...over,
});
const from = (domain: string | null, over: Partial<RuleInput> = {}) =>
  input(4000, { chosen: aQuote(4000, { merchant_domain: domain }), ...over });
const item = (over: Parameters<typeof aQuote>[1]) => input(4000, { chosen: aQuote(4000, over) });
const human = { mode: "human" } as const;
const usd = (amount_minor: number) => ({ amount_minor, currency: "USD" });

const resultOf = (rule: GuardianRule, given: RuleInput) =>
  evaluateRules(given).find((r) => r.rule === rule);

type Row = [name: string, given: RuleInput, expected: RuleVerdict];
const table: Record<GuardianRule, Row[]> = {
  per_transaction_cap: [
    ["£150.00, exactly the cap", input(15000), "pass"],
    ["£150.01", input(15001), "fail"],
    ["less than nothing", input(-4000), "fail"],
    ["two at £80", input(8000, { quantity: 2 }), "fail"],
    ["£149 when quoted, £151 now", input(14900, { fresh: freshAt(15100) }), "fail"],
    ["another currency", input(4000, { fresh: freshAt(0, { price: usd(4000) }) }), "fail"],
  ],
  session_budget: [
    ["£40 on a £40 brief", input(4000, { brief_budget: gbp(4000) }), "pass"],
    ["£40.01 on a £40 brief", input(4001, { brief_budget: gbp(4000) }), "fail"],
    [
      "£25 with £20 of £40 spent",
      input(2500, { brief_budget: gbp(4000), spent_minor: 2000 }),
      "fail",
    ],
    ["£40 with £160 of £200 spent", input(4000, { spent_minor: 16000 }), "pass"],
    ["£40 with £160.01 of £200 spent", input(4000, { spent_minor: 16001 }), "fail"],
    [
      "a brief that allows more than the policy",
      input(4000, { brief_budget: gbp(99999), spent_minor: 16001 }),
      "fail",
    ],
    ["a brief in another currency", input(4000, { brief_budget: usd(9000) }), "fail"],
  ],
  velocity_limit: [
    ["the 5th in the window", input(4000, { recent_checkouts: 4 }), "pass"],
    ["the 6th in the window", input(4000, { recent_checkouts: 5 }), "fail"],
  ],
  merchant_allowlist: [
    ["a listed shop", from("shop.example"), "pass"],
    ["a listed shop in capitals", from("Shop.Example"), "pass"],
    ["a listed shop with www", from("www.shop.example"), "pass"],
    ["an unlisted shop, sandbox run", from("other.example"), "needs_approval"],
    ["an unlisted shop, human run", from("other.example", human), "warn"],
    ["no domain", from(null), "needs_approval"],
    [
      "a listed name in front of another domain",
      from("shop.example.evil.example"),
      "needs_approval",
    ],
    ["a domain that ends the same way", from("evilshop.example"), "needs_approval"],
    ["a subdomain nobody listed", from("evil.shop.example"), "needs_approval"],
    [
      "a listed domain used only as the shop's name",
      item({ merchant: "shop.example", merchant_domain: "evil.example" }),
      "needs_approval",
    ],
  ],
  category_rules: [
    ["nothing blocked", input(), "pass"],
    ["a blocked category", item({ category: "weapons" }), "fail"],
    ["a category inside a blocked one", item({ category: "Weapons > Swords" }), "fail"],
    ["a blocked word in the title", item({ title: "Chef's KNIFE, 20cm" }), "fail"],
    ["a blocked word in the description", item({ description: "Comes with a knife." }), "fail"],
    ["a blocked phrase across a line break", item({ description: "A gift\n  card" }), "fail"],
    ["a word that only contains a blocked one", item({ title: "Penknifelike pot" }), "pass"],
  ],
  approval_threshold: [
    ["£50.00", input(5000), "pass"],
    ["£50.01", input(5001), "warn"],
    ["£100.00", input(10000), "warn"],
    ["£100.01", input(10001), "needs_approval"],
    ["£100.01 in a human run", input(10001, human), "needs_approval"],
    ["three at £40", input(4000, { quantity: 3 }), "needs_approval"],
  ],
  stale_quote_guard: [
    ["no change", input(10000), "pass"],
    ["up 5%", input(10000, { fresh: freshAt(10500) }), "pass"],
    ["up a penny more", input(10000, { fresh: freshAt(10501) }), "fail"],
    ["down 5%", input(10000, { fresh: freshAt(9500) }), "pass"],
    ["down a penny more", input(10000, { fresh: freshAt(9499) }), "fail"],
    ["free when quoted, not now", input(0, { fresh: freshAt(1) }), "fail"],
    [
      "out of stock",
      input(4000, { fresh: freshAt(4000, { availability: "out_of_stock" }) }),
      "fail",
    ],
    ["another currency", input(4000, { fresh: freshAt(0, { price: usd(4000) }) }), "fail"],
    ["no answer", input(4000, { fresh: { status: "unavailable", reason: "timed out" } }), "fail"],
    [
      "no answer, human run",
      input(4000, { ...human, fresh: { status: "unavailable", reason: "x" } }),
      "fail",
    ],
    ["shop wouldn't confirm, sandbox", input(4000, { store_check: "unknown" }), "needs_approval"],
    ["shop wouldn't confirm, human", input(4000, { ...human, store_check: "unknown" }), "warn"],
    ["shop shows another price, sandbox", input(4000, { store_check: "price_differs" }), "fail"],
    [
      "shop shows another price, human",
      input(4000, { ...human, store_check: "price_differs" }),
      "warn",
    ],
    [
      "shop uses another currency, sandbox",
      input(4000, { store_check: "currency_differs" }),
      "fail",
    ],
  ],
};

describe.each(Object.entries(table) as [GuardianRule, Row[]][])("%s", (rule, rows) => {
  it.each(rows)("%s", (_, given, expected) => {
    expect(resultOf(rule, given)?.verdict).toBe(expected);
  });
});

describe("every evaluation", () => {
  it("has all seven rules, in order, with a version and a reason, even when all goes wrong", () => {
    const worst = input(99999, {
      quantity: 9,
      fresh: { status: "unavailable", reason: "timed out" },
      recent_checkouts: 99,
    });
    for (const given of [input(), worst]) {
      const results = evaluateRules(given);
      expect(results.map((r) => r.rule)).toEqual(GuardianRule.options);
      for (const r of results) {
        expect(r.version).not.toBe("");
        expect(r.detail).not.toBe("");
      }
    }
  });

  it("states the numbers it compared", () => {
    const detail = resultOf("per_transaction_cap", input(8000, { quantity: 2 }))?.detail;
    expect(detail).toContain("160.00");
    expect(detail).toContain("150.00");
  });

  it("says whether the category came from the source or only words were checked", () => {
    const none = resultOf("category_rules", input())?.detail;
    const given = resultOf("category_rules", item({ category: "Kitchen" }))?.detail;
    expect(none).toMatch(/no category/i);
    expect(given).toContain("Kitchen");
  });
});
