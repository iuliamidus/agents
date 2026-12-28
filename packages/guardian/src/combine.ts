import type { Decision, RuleResult } from "@openhouse/schema";

/** Any failure denies; otherwise any `needs_approval` asks; otherwise allow. */
export function combine(_results: RuleResult[]): Decision {
  throw new Error("not implemented");
}
