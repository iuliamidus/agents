import { describe, expect, it } from "vitest";
import { validateEvent } from "./index.js";

describe("validateEvent", () => {
  it("rejects non-object input", () => {
    const result = validateEvent("nope");
    expect(result.ok).toBe(false);
  });

  it("rejects input without a type field", () => {
    const result = validateEvent({ payload: {} });
    expect(result).toEqual({ ok: false, error: "missing type" });
  });

  it("rejects unknown event types (registry is empty in W1 session 1)", () => {
    const result = validateEvent({ type: "run.created" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/unknown event type/);
    }
  });
});
