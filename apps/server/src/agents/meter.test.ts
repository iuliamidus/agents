import type Anthropic from "@anthropic-ai/sdk";
import type { Event } from "@openhouse/schema";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod/v4";
import { AnthropicLlmClient, type LlmClient, type ModelCall } from "./llm.js";
import { metered } from "./meter.js";
import { costOf } from "./prices.js";

const none = {
  input_tokens: 0,
  output_tokens: 0,
  cache_read_tokens: 0,
  cache_write_tokens: 0,
  web_searches: 0,
};
const M = 1_000_000;

describe("costOf", () => {
  // Against the published table, in millionths of a dollar.
  it.each([
    ["claude-opus-5", { input_tokens: M }, 5 * M],
    ["claude-opus-5", { output_tokens: M }, 25 * M],
    ["claude-opus-5", { cache_read_tokens: M }, 0.5 * M],
    ["claude-opus-5", { cache_write_tokens: M }, 6.25 * M],
    ["claude-sonnet-5-6", { input_tokens: M, output_tokens: M }, 12 * M],
    ["claude-haiku-4-5", { input_tokens: M, output_tokens: M }, 6 * M],
    ["claude-sonnet-5-6", { web_searches: 3 }, 30_000],
    ["claude-opus-5", { input_tokens: 2000, output_tokens: 700 }, 27_500],
  ])("%s %j", (model, used, cost) => {
    expect(costOf(model, { ...none, ...used })).toBe(cost);
  });

  it("reads a dated name as the model it is", () => {
    expect(costOf("claude-haiku-4-5-20251001", { ...none, input_tokens: M })).toBe(M);
  });

  it("doesn't guess a price for a model it has none for", () => {
    expect(costOf("claude-something-new", { ...none, input_tokens: M })).toBeNull();
  });

  it("rounds up, so that small calls aren't recorded as free", () => {
    expect(costOf("claude-sonnet-5-6", { ...none, cache_read_tokens: 1 })).toBe(1);
  });
});

describe("the client reports every call", () => {
  const usage = {
    input_tokens: 10,
    output_tokens: 20,
    cache_read_input_tokens: 30,
    cache_creation_input_tokens: null,
    server_tool_use: { web_search_requests: 2 },
  };
  const ask = async (method: "create" | "parse", reply: () => Promise<unknown>) => {
    const client = { messages: { [method]: reply } } as unknown as Anthropic;
    const calls: ModelCall[] = [];
    const req = {
      role: "analyst" as const,
      system: "",
      messages: [],
      onCall: (c: ModelCall) => calls.push(c),
    };
    const llm = new AnthropicLlmClient(client);
    const work =
      method === "create" ? llm.complete(req) : llm.parse({ ...req, schema: z.object({}) });
    const failed = await work.then(
      () => false,
      () => true,
    );
    return { calls, failed };
  };
  const used = {
    input_tokens: 10,
    output_tokens: 20,
    cache_read_tokens: 30,
    cache_write_tokens: 0,
    web_searches: 2,
  };

  it("complete", async () => {
    const { calls } = await ask("create", async () => ({ content: [], usage }));
    expect(calls).toEqual([{ model: expect.any(String), usage: used }]);
  });

  it("parse, even when the answer was no use: it was still paid for", async () => {
    const { calls, failed } = await ask("parse", async () => ({ parsed_output: null, usage }));
    expect(failed).toBe(true);
    expect(calls).toEqual([{ model: expect.any(String), usage: used }]);
  });

  it.each(["create", "parse"] as const)("%s, as unknown, when it fails", async (method) => {
    const { calls, failed } = await ask(method, () => Promise.reject(new Error("overloaded")));
    expect(failed).toBe(true);
    expect(calls).toEqual([{ model: expect.any(String), usage: null }]);
  });
});

describe("metered", () => {
  const setUp = (llm: Partial<LlmClient>) => {
    const emit = vi.fn(async (_: Omit<Event, "run_id" | "seq" | "ts">) => {});
    return { emit, llm: metered(llm as LlmClient, emit) };
  };
  const req = { role: "intent" as const, system: "", messages: [] };

  it("writes down who called, what it used and what that costs, before the answer is used", async () => {
    const { emit, llm } = setUp({
      complete: async ({ onCall }) => {
        onCall?.({ model: "claude-opus-5", usage: { ...none, output_tokens: 100 } });
        return {} as Anthropic.Message;
      },
    });
    await llm.complete(req);
    expect(emit.mock.calls.map(([e]) => e)).toEqual([
      {
        actor: "system",
        type: "model.called",
        payload: {
          model: "claude-opus-5",
          usage: { ...none, output_tokens: 100 },
          cost_micro_usd: 2500,
          prices_as_of: expect.stringMatching(/^\d{4}-\d\d-\d\d$/),
        },
      },
    ]);
  });

  it("writes down a failed call as unknown, and still fails", async () => {
    const { emit, llm } = setUp({
      parse: async ({ onCall }) => {
        onCall?.({ model: "claude-opus-5", usage: null });
        throw new Error("overloaded");
      },
    });
    await expect(llm.parse({ ...req, role: "analyst", schema: z.object({}) })).rejects.toThrow(
      "overloaded",
    );
    expect(emit.mock.calls[0]?.[0]).toMatchObject({
      actor: "analyst",
      payload: { usage: null, cost_micro_usd: null },
    });
  });
});
