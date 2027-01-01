import type Anthropic from "@anthropic-ai/sdk";
import type { Event } from "@openhouse/schema";
import { describe, expect, it } from "vitest";
import { createInMemoryDb } from "../db.js";
import { aListing } from "../sources/__fixtures__/listing.js";
import type { LiveSources } from "../sources/index.js";
import type { LlmClient, LlmRequest } from "./llm.js";
import { runScout } from "./roles.js";
import { SCOUT_LIMITS } from "./tools/scout.js";
import type { AgentContext, RunState } from "./types.js";

type Block = Record<string, unknown>;
type Step = { stop?: string; content: Block[] } | ((req: LlmRequest) => Block[]);

const call = (name: string, input: unknown, id = `t_${Math.random()}`): Block => ({
  type: "tool_use",
  id,
  name,
  input,
});
const webSearch = (id: string, query: string): Block => ({
  type: "server_tool_use",
  id,
  name: "web_search",
  input: { query },
});
const webResults = (id: string, ...urls: string[]): Block => ({
  type: "web_search_tool_result",
  tool_use_id: id,
  content: urls.map((url) => ({ type: "web_search_result", url })),
});
// The tool results Scout was last sent.
const lastResults = (req: LlmRequest) =>
  req.messages.at(-1)?.content as unknown as { content: string; is_error?: boolean }[];
const quoteIds = (req: LlmRequest): string[] =>
  lastResults(req).flatMap((r) =>
    r.is_error ? [] : JSON.parse(r.content).quotes.map((q: { quote_id: string }) => q.quote_id),
  );

// Play a scripted Scout. The last step repeats if the loop outlives the script.
async function play(
  steps: Step[],
  over: Partial<LiveSources> = {},
  condition: "new" | "secondhand" | null = null,
) {
  const requests: LlmRequest[] = [];
  const llm = {
    async complete(req: LlmRequest) {
      requests.push({ ...req, messages: [...req.messages] });
      const step = steps[Math.min(requests.length, steps.length) - 1] as Step;
      const content = typeof step === "function" ? step(req) : step.content;
      const stop = typeof step === "function" ? "tool_use" : (step.stop ?? "tool_use");
      return { content, stop_reason: stop } as unknown as Anthropic.Message;
    },
  } as unknown as LlmClient;

  const events: Event[] = [];
  const state = {
    brief: "a wool jumper under £50",
    intent: {
      item: "wool jumper",
      constraints: [],
      preferences: [],
      budget: { amount_minor: 5000, currency: "GBP" },
      condition,
    },
    candidates: [],
  } as unknown as RunState;
  const ctx: AgentContext = {
    db: createInMemoryDb(),
    state,
    emit: async (e) => void events.push(e as Event),
  };
  const asked: string[] = [];
  const sources: LiveSources = {
    searchCatalog: async (q) => {
      asked.push(q.query);
      return [aListing()];
    },
    askShop: async () => null,
    readPage: async (url) => {
      asked.push(url);
      return [aListing({ source: "web" })];
    },
    requote: async () => ({ status: "unavailable", reason: "Scout never asks for this" }),
    ...over,
  };
  const run = runScout(ctx, llm, sources, "uk");
  return { run, state, events, requests, asked };
}

const queried = (events: Event[]) =>
  events.flatMap((e) => (e.type === "scout.source_queried" ? [e.payload] : []));
const searchThenNominate: Step[] = [
  { content: [call("search_catalog", { query: "jumper" })] },
  (req) => [call("nominate", { quote_ids: quoteIds(req) })],
];

describe("Scout", () => {
  it("passes on only what it nominates", async () => {
    const { run, state, events } = await play(
      [
        searchThenNominate[0] as Step,
        (req) => [call("nominate", { quote_ids: quoteIds(req).slice(0, 1) })],
      ],
      { searchCatalog: async () => [aListing({ title: "A" }), aListing({ title: "B" })] },
    );
    await run;
    expect(state.candidates.map((c) => c.title)).toEqual(["A"]);
    expect(queried(events)[0]).toMatchObject({ result_count: 2, error: null });
    expect(events.filter((e) => e.type === "scout.candidate_added")).toHaveLength(1);
  });

  it.each([
    ["new", ["New", "Unsaid"]],
    ["secondhand", ["Used", "Unsaid"]],
    [null, ["New", "Used", "Unsaid"]],
  ] as const)("holds the search to %s, whatever the source sent", async (condition, expected) => {
    let told: unknown;
    let asked: unknown;
    const { run, state } = await play(
      [
        searchThenNominate[0] as Step,
        (req) => {
          told = JSON.parse(lastResults(req)[0]?.content ?? "").quotes.map(
            (q: { condition: string }) => q.condition,
          );
          return [call("nominate", { quote_ids: quoteIds(req) })];
        },
      ],
      {
        searchCatalog: async (q) => {
          asked = q.condition;
          return [
            aListing({ title: "New", condition: "new" }),
            aListing({ title: "Used", condition: "secondhand" }),
            aListing({ title: "Unsaid" }),
          ];
        },
      },
      condition,
    );
    await run;
    expect(asked).toBe(condition);
    expect(state.candidates.map((c) => c.title)).toEqual(expected);
    // Silence is passed on as silence, not as new.
    expect(told).toContain("not stated");
  });

  it("drops foreign prices and anything over budget, whatever the source sent", async () => {
    const { run, state } = await play(searchThenNominate, {
      searchCatalog: async () => [
        aListing({ title: "ok", minor: 5000 }),
        aListing({ title: "rand", minor: 4000, currency: "ZAR" }),
        aListing({ title: "dear", minor: 5001 }),
      ],
    });
    await run;
    expect(state.candidates.map((c) => c.title)).toEqual(["ok"]);
  });

  it("refuses a quote id it never saw, and lets Scout try again", async () => {
    const { run, state, requests } = await play([
      { content: [call("nominate", { quote_ids: ["q_invented"] })] },
      { content: [call("nominate", { quote_ids: [] })] },
    ]);
    await run;
    expect(lastResults(requests[1] as LlmRequest)[0]).toMatchObject({ is_error: true });
    expect(state.candidates).toEqual([]);
  });

  it("records why a source failed, and carries on", async () => {
    const { run, events, state } = await play(
      [
        { content: [call("search_catalog", { query: "jumper" })] },
        { content: [call("nominate", { quote_ids: [] })] },
      ],
      {
        searchCatalog: async () => {
          throw new Error("Shopify answered 503");
        },
      },
    );
    await run;
    expect(queried(events)[0]).toMatchObject({ result_count: 0, error: "Shopify answered 503" });
    expect(state.candidates).toEqual([]);
  });

  // A listing could otherwise send Scout anywhere, carrying what it knows.
  it("opens only pages that web search returned", async () => {
    const good = "https://shop.example/p/1";
    const { run, asked } = await play([
      { content: [call("read_product_page", { url: "https://evil.example/?brief=secret" })] },
      {
        content: [
          webSearch("w1", "jumper"),
          webResults("w1", good),
          call("read_product_page", { url: good }),
        ],
      },
      { content: [call("nominate", { quote_ids: [] })] },
    ]);
    await run;
    expect(asked).toEqual([good]);
  });

  it("finishes a web search that was deferred behind one of our tools", async () => {
    const { run, events, requests } = await play([
      { content: [webSearch("w1", "wool jumper"), call("search_catalog", { query: "jumper" })] },
      { content: [webResults("w1", "https://a.example/1"), call("nominate", { quote_ids: [] })] },
    ]);
    await run;
    // Only tool results may be sent back, or the API rejects the turn.
    expect(lastResults(requests[1] as LlmRequest).every((b) => "tool_use_id" in b)).toBe(true);
    expect(queried(events).map((q) => [q.source_id, q.query])).toEqual([
      ["shopify_catalog", "jumper"],
      ["web_search", "wool jumper"],
    ]);
  });

  it("carries on after a paused turn, adding nothing of its own", async () => {
    const { run, requests } = await play([
      { stop: "pause_turn", content: [webSearch("w1", "jumper")] },
      { content: [webResults("w1"), call("nominate", { quote_ids: [] })] },
    ]);
    await run;
    expect(requests[1]?.messages.at(-1)?.role).toBe("assistant");
  });

  // Found by the first live web-search run. The API ties Claude's thinking to the
  // exact request that came before it, and a scripted model can't object.
  it("only ever adds to the conversation: same tools, same earlier messages", async () => {
    const { run, requests } = await play([
      { content: [webSearch("w1", "x"), webResults("w1"), call("search_catalog", { query: "x" })] },
      { stop: "end_turn", content: [{ type: "text", text: "Done." }] },
      { content: [call("nominate", { quote_ids: [] })] },
    ]);
    await run;
    expect(requests).toHaveLength(3);
    for (const [i, later] of requests.slice(1).entries()) {
      const earlier = requests[i] as LlmRequest;
      expect(later.tools).toEqual(earlier.tools);
      expect(later.system).toEqual(earlier.system);
      expect(later.messages.slice(0, earlier.messages.length)).toEqual(earlier.messages);
    }
    expect(requests[0]?.tools).toContainEqual(
      expect.objectContaining({ name: "web_search", max_uses: SCOUT_LIMITS.webSearches }),
    );
  });

  it("limits searches, and gives up on a Scout that never finishes", async () => {
    const { run, asked } = await play([{ content: [call("search_catalog", { query: "again" })] }]);
    await expect(run).rejects.toThrow(/turn budget/);
    expect(asked).toHaveLength(SCOUT_LIMITS.catalogSearches);
  });
});
