import { describe, expect, it } from "vitest";
import { aPolicy } from "./__fixtures__/request.js";
import { parsePolicy } from "./policy.js";

// The limits themselves are tested with the schema. This is about what a person
// editing the config sees.
describe("parsePolicy", () => {
  it("hands back a valid policy", () => {
    expect(parsePolicy(aPolicy())).toEqual({ ok: true, policy: aPolicy() });
  });

  it("names the field that is missing", () => {
    const result = parsePolicy({ ...aPolicy(), session_budget: undefined });
    expect(result).toEqual({ ok: false, error: expect.stringContaining("session_budget") });
  });

  it("names a misspelt field, instead of ignoring it", () => {
    const result = parsePolicy({ ...aPolicy(), per_transacton_cap: 100 });
    expect(result).toEqual({ ok: false, error: expect.stringContaining("per_transacton_cap") });
  });

  it("doesn't throw on something that isn't a policy at all", () => {
    expect(parsePolicy(null).ok).toBe(false);
    expect(parsePolicy("£100").ok).toBe(false);
  });
});
