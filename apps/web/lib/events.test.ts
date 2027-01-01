import type { Event } from "@openhouse/schema";
import { describe, expect, it } from "vitest";
import { describeShopper, otherFinds } from "./events";

const price = { amount_minor: 1000, currency: "GBP" };
const passed = (quote_id: string, score: number | null) => ({
  quote_id,
  title: quote_id,
  price,
  score,
  reason: "too thin",
});
const found = (quote_id: string) =>
  ({ type: "scout.candidate_added", payload: { quote: { quote_id, merchant: "Shop" } } }) as Event;
const decided = (alternatives_rejected: unknown[]) =>
  ({ type: "analyst.decided", payload: { alternatives_rejected } }) as Event;

describe("otherFinds", () => {
  it("puts the best first and the unscored last, up to a limit", () => {
    const events = [
      found("a"),
      decided([passed("a", 40), passed("b", null), passed("c", 80), passed("d", 60)]),
    ];
    expect(otherFinds(events, 9).map((f) => f.quote_id)).toEqual(["c", "d", "a", "b"]);
    expect(otherFinds(events, 2)).toHaveLength(2);
    expect(otherFinds(events, 9)[2]?.quote?.merchant).toBe("Shop");
  });

  it("still has something to show when the Analyst chose nothing", () => {
    const declined = {
      type: "analyst.declined",
      payload: { candidates_rejected: [passed("a", 10)] },
    } as Event;
    expect(otherFinds([declined], 5)).toHaveLength(1);
    expect(otherFinds([], 5)).toEqual([]);
  });
});

it("describes saved preferences in a few words", () => {
  expect(describeShopper(null)).toBe("");
  const saved = { shopping_for: "women", size: "UK 12", notes: null } as const;
  expect(describeShopper({ ...saved, new_only: false })).toBe("for women, size UK 12");
  expect(describeShopper({ ...saved, new_only: true })).toBe("for women, size UK 12, new only");
});
