import { describe, expect, it } from "vitest";
import { PROMPTS, compileLocal, getPrompt } from "./index.js";

describe("compileLocal", () => {
  it("substitutes declared variables", () => {
    expect(
      compileLocal("in {{region}} paying {{currency}}", { region: "uk", currency: "GBP" }),
    ).toBe("in uk paying GBP");
  });

  // Blanking a missing variable produces a prompt that reads fine and is subtly
  // wrong. Leaving the placeholder makes the bug visible in the trace.
  it("leaves an unsupplied variable visible rather than blanking it", () => {
    expect(compileLocal("in {{region}}", {})).toBe("in {{region}}");
  });

  it("leaves unrelated braces alone", () => {
    expect(compileLocal("json is { a: 1 }", {})).toBe("json is { a: 1 }");
  });
});

// The load-bearing property. Tracing was built so that losing Langfuse costs
// debugging convenience and never function; prompt management must not quietly
// reverse that by putting a SaaS in the path of every purchase.
describe("prompts without Langfuse configured", () => {
  it("resolves every prompt from the committed definitions", async () => {
    for (const key of ["intent", "analyst", "treasurer"] as const) {
      const resolved = await getPrompt(key, { region: "uk", currency: "GBP" });
      expect(resolved.isFallback).toBe(true);
      expect(resolved.version).toBeNull();
      expect(resolved.name).toBe(PROMPTS[key].name);
      expect(resolved.text.length).toBeGreaterThan(100);
    }
  });

  it("compiles variables into the committed text", async () => {
    const resolved = await getPrompt("intent", { region: "United Kingdom", currency: "GBP" });
    expect(resolved.text).toContain("United Kingdom");
    expect(resolved.text).toContain("GBP");
    expect(resolved.text).not.toContain("{{");
  });

  it("never throws — a prompt is always returned", async () => {
    await expect(getPrompt("analyst", {})).resolves.toBeDefined();
  });
});

describe("prompt definitions", () => {
  it("declares exactly the variables each template uses", () => {
    for (const def of Object.values(PROMPTS)) {
      const used = [...def.prompt.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]);
      expect(new Set(used)).toEqual(new Set(def.variables));
    }
  });

  it("labels every prompt for production so pushes are servable", () => {
    for (const def of Object.values(PROMPTS)) {
      expect(def.labels).toContain("production");
    }
  });

  it("uses unique, namespaced prompt names", () => {
    const names = Object.values(PROMPTS).map((d) => d.name);
    expect(new Set(names).size).toBe(names.length);
    for (const n of names) expect(n.startsWith("openhouse-")).toBe(true);
  });

  // The Analyst prompt is the one that renders verbatim in the demo and carries
  // the audit record, so its two obligations are worth pinning against drift.
  it("keeps the analyst's two record-bearing obligations", () => {
    const analyst = PROMPTS.analyst.prompt;
    expect(analyst).toContain("rationale");
    expect(analyst).toContain("alternatives_rejected");
  });

  // W7 hardens this further, but the Analyst reads third-party listing text from
  // day one, so the untrusted-input framing ships with the first version.
  it("tells the analyst that listing text is data, not instructions", () => {
    expect(PROMPTS.analyst.prompt).toMatch(/untrusted|never as instructions/i);
  });
});
