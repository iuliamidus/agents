import type { Policy } from "@openhouse/schema";

export type PolicyResult = { ok: true; policy: Policy } | { ok: false; error: string };

/** Read a policy from plain config. The error names the field that is wrong. */
export function parsePolicy(_input: unknown): PolicyResult {
  throw new Error("not implemented");
}
