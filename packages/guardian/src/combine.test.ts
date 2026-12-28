import type { Decision, RuleVerdict } from "@openhouse/schema";
import { expect, it } from "vitest";
import { combine } from "./combine.js";

const results = (...verdicts: RuleVerdict[]) =>
  verdicts.map((verdict) => ({
    rule: "session_budget" as const,
    version: "1",
    verdict,
    detail: "x",
  }));

it.each<[RuleVerdict[], Decision]>([
  [["pass", "pass"], "allow"],
  [["pass", "warn"], "allow"],
  [["pass", "not_applicable"], "allow"],
  [["pass", "warn", "needs_approval"], "needs_approval"],
  [["needs_approval", "fail"], "deny"],
  [["fail", "needs_approval", "pass"], "deny"],
  // Nothing was checked, so nothing was cleared.
  [[], "deny"],
])("%j gives %s", (verdicts, expected) => {
  expect(combine(results(...verdicts))).toBe(expected);
});
