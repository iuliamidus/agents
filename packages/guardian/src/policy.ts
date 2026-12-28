import { Policy } from "@openhouse/schema";

export type PolicyResult = { ok: true; policy: Policy } | { ok: false; error: string };

/** Read a policy from plain config. The error names the field that is wrong. */
export function parsePolicy(input: unknown): PolicyResult {
  const parsed = Policy.safeParse(input);
  if (parsed.success) return { ok: true, policy: parsed.data };
  const error = parsed.error.issues
    .map((issue) => `${issue.path.join(".") || "policy"}: ${issue.message}`)
    .join("; ");
  return { ok: false, error };
}
