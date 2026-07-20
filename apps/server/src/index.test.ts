import { describe, expect, it } from "vitest";

describe("server smoke", () => {
  it("has a valid PORT default", () => {
    const port = Number(process.env.PORT ?? 3001);
    expect(Number.isFinite(port)).toBe(true);
  });
});
