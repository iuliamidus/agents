import { describe, expect, it } from "vitest";
import { flushTracing, __maskSecretsForTest as mask, tracingEnabled } from "./instrumentation.js";

// The load-bearing property: Langfuse is dev-side observability, never part of
// the product's evidence chain. An unconfigured or broken Langfuse must be
// invisible to everything else.
describe("tracing is optional", () => {
  it("is disabled when no keys are configured", () => {
    // The test process has no LANGFUSE_* keys, which is the default for anyone
    // cloning the repo. If this ever flips true in CI, tests would start
    // shipping spans to someone's project.
    expect(tracingEnabled).toBe(false);
  });

  it("flushes without throwing when tracing is disabled", async () => {
    await expect(flushTracing()).resolves.toBeUndefined();
  });
});

describe("mask", () => {
  it("redacts Stripe secret and restricted keys", () => {
    expect(mask({ data: "using sk_test_abc123DEF456 now" })).toBe("using sk_test_*** now");
    expect(mask({ data: "rk_live_zzz999" })).toBe("rk_live_***");
  });

  it("redacts shared payment tokens and Langfuse keys", () => {
    expect(mask({ data: "spt_1U9A80IAWvOYgKIi" })).toBe("spt_***");
    expect(mask({ data: "sk-lf-1234-5678" })).toBe("sk-lf-***");
  });

  it("walks nested objects and arrays", () => {
    const masked = mask({
      data: {
        note: "token spt_abc123",
        items: [{ key: "sk_test_deadbeef99" }],
        count: 3,
      },
    });

    expect(masked).toEqual({
      note: "token spt_***",
      items: [{ key: "sk_test_***" }],
      count: 3,
    });
  });

  it("leaves ordinary values untouched", () => {
    expect(mask({ data: "Men's Cruiser - Shadow Blue" })).toBe("Men's Cruiser - Shadow Blue");
    expect(mask({ data: { added: 12, errors: [] } })).toEqual({ added: 12, errors: [] });
  });

  it("does not mangle a product url that merely contains a matching prefix", () => {
    // Guards against an over-eager pattern eating legitimate catalog data.
    expect(mask({ data: "https://shop.example.com/products/desk" })).toBe(
      "https://shop.example.com/products/desk",
    );
  });
});
