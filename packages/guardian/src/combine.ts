import type { Decision, RuleResult } from "@openhouse/schema";

/** Any failure denies; otherwise any `needs_approval` asks; otherwise allow. */
export function combine(results: RuleResult[]): Decision {
  // Nothing was checked, so nothing was cleared.
  if (results.length === 0) return "deny";
  if (results.some((r) => r.verdict === "fail")) return "deny";
  if (results.some((r) => r.verdict === "needs_approval")) return "needs_approval";
  return "allow";
}
