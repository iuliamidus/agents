import { describe, expect, it } from "vitest";
import { GUARDIAN_VERSION } from "./index.js";

describe("guardian", () => {
  it("exposes a version string (real API lands in W4, TDD)", () => {
    expect(GUARDIAN_VERSION).toBe("0.0.0");
  });
});
