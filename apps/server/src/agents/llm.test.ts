import { describe, expect, it } from "vitest";
import { llmFromEnv } from "./llm.js";

const KEY = "sk-ant-api03-".padEnd(108, "x");

describe("llmFromEnv", () => {
  it("returns null with no key, so the run endpoint can refuse cleanly", () => {
    expect(llmFromEnv({} as NodeJS.ProcessEnv)).toBeNull();
  });

  it("builds a client from a workspace-scoped key alone", () => {
    expect(llmFromEnv({ ANTHROPIC_API_KEY: KEY } as NodeJS.ProcessEnv)).not.toBeNull();
  });

  it("accepts an org-level key paired with a workspace id", () => {
    expect(
      llmFromEnv({
        ANTHROPIC_API_KEY: KEY,
        ANTHROPIC_WORKSPACE_ID: "wrkspc_01ABCDEF",
      } as NodeJS.ProcessEnv),
    ).not.toBeNull();
  });

  // These two fields sit next to each other in .env and only one is a secret.
  // Pasting a key into the wrong one produced an API error that named neither
  // field, and sent a live credential as a header value.
  it("refuses to send an API key as the workspace-id header, and says to rotate it", () => {
    expect(() =>
      llmFromEnv({ ANTHROPIC_API_KEY: KEY, ANTHROPIC_WORKSPACE_ID: KEY } as NodeJS.ProcessEnv),
    ).toThrow(/rotate it/);
  });
});
