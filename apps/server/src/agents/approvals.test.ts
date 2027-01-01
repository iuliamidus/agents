import type Anthropic from "@anthropic-ai/sdk";
import type { Event, FreshPrice } from "@openhouse/schema";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import { type Db, createInMemoryDb } from "../db.js";
import { auditRecords, runs } from "../db/schema.js";
import { DEMO_POLICIES } from "../guardian/policies.js";
import type { ChargeInput } from "../payments/handler.js";
import { aListing } from "../sources/__fixtures__/listing.js";
import type { LiveSources } from "../sources/index.js";
import { IDLE_MS, closeAbandonedRuns } from "./abandoned.js";
import { type Answerer, closeUnansweredRuns, createAnswerer } from "./answer.js";
import { ANSWER_MS } from "./approvals.js";
import type { LlmClient, LlmRequest } from "./llm.js";
import { loadEvents } from "./log.js";
import { rebuild } from "./rebuild.js";
import { type RunDeps, startRun } from "./run.js";
import type { RunState } from "./types.js";

const PASSCODE = "a made-up passcode";

// A model that works only from the conversation it is given, as the real one does.
// So a run can carry on with a new one, as it does after a restart.
class Model implements LlmClient {
  asks = 0;
  constructor(private readonly quantity = 1) {}

  async parse<T>(req: LlmRequest): Promise<T> {
    if (req.role === "intent") {
      return { item: "jumper", constraints: ["wool"], preferences: [], budget_minor: null } as T;
    }
    const { candidates } = JSON.parse(String(req.messages[0]?.content));
    const [first, second] = candidates.map((c: { id: string }) => c.id);
    return {
      chosen_product_id: first,
      score: 90,
      rationale: "It is wool.",
      caveat: null,
      criteria: [],
      alternatives_rejected: [{ product_id: second, reason: "Thinner.", score: 10 }],
    } as T;
  }

  async complete(req: LlmRequest): Promise<Anthropic.Message> {
    const results = req.messages.flatMap((m) =>
      Array.isArray(m.content) ? m.content.filter((b) => b.type === "tool_result") : [],
    );
    const last = JSON.parse(String((results.at(-1) as { content?: string })?.content ?? "null"));
    const use = (name: string, input: object) =>
      ({
        stop_reason: "tool_use",
        content: [{ type: "tool_use", id: `t${results.length}`, name, input }],
      }) as unknown as Anthropic.Message;

    if (req.role === "scout") {
      if (!last) return use("search_catalog", { query: "jumper" });
      return use("nominate", {
        quote_ids: last.quotes.map((q: { quote_id: string }) => q.quote_id),
      });
    }
    if (last?.order || last?.handed_over) {
      return { stop_reason: "end_turn", content: [] } as unknown as Anthropic.Message;
    }
    if (last) return use("complete_checkout_session", last);
    this.asks++;
    const quote_id = /"quote_id":"([^"]+)"/.exec(String(req.messages[0]?.content))?.[1];
    return req.tools?.some((t) => "name" in t && t.name === "hand_off_checkout")
      ? use("hand_off_checkout", { quote_id })
      : use("create_checkout_session", { quote_id, quantity: this.quantity });
  }
}

let db: Db;
let charged: ChargeInput[];
let price: number;
beforeEach(() => {
  db = createInMemoryDb();
  charged = [];
  price = 4500;
});

const sources: LiveSources = {
  searchCatalog: async () => [
    aListing({ product_ref: "a", minor: 4500 }),
    aListing({ product_ref: "b", minor: 3000 }),
  ],
  askShop: async () => null,
  readPage: async () => [aListing({ minor: 4500 })],
  requote: async (): Promise<FreshPrice> => ({
    status: "fetched",
    price: { amount_minor: price, currency: "GBP" },
    availability: "in_stock",
    fetched_at: new Date().toISOString(),
  }),
};

// The shop isn't on the demo's list, so every sandbox run needs a person.
const deps = (over: Partial<RunDeps> = {}): RunDeps => ({
  db,
  llm: new Model(),
  payments: {
    id: "spy",
    charge: async (input) => {
      charged.push(input);
      return { ok: true, payment_id: "pi_1" };
    },
  },
  sources,
  askPeople: true,
  ...over,
});
const ask = async (over: Partial<RunDeps> = {}, mode: "human" | "sandbox" = "sandbox") =>
  (await startRun({ ...deps(over), brief: "a jumper", region: "uk", mode })).runId;

const trail = (runId: string) => loadEvents(db, runId).events;
const last = (runId: string) => trail(runId).at(-1) as Event;
const statusOf = (runId: string) =>
  db
    .select()
    .from(runs)
    .all()
    .find((r) => r.id === runId)?.status;
const pending = (runId: string) => {
  const event = trail(runId)
    .filter((e) => e.type === "approval.requested")
    .at(-1);
  if (event?.type !== "approval.requested") throw new Error("nobody was asked");
  return event.payload;
};
type Words = "yes" | "no" | "refresh";
/** Answer, and wait for whatever that sets off. */
const say = async (answerer: Answerer, runId: string, answer: Words, passcode = PASSCODE) => {
  const reply = await answerer(runId, {
    approval_id: pending(runId).approval_id,
    answer,
    passcode,
  });
  await reply.work;
  return reply.status;
};
const answerer = (over: Partial<RunDeps> = {}) => createAnswerer(deps(over), PASSCODE);

describe("when the Guardian needs a person", () => {
  it("the run waits, having said what it wants to buy and every reason it is asking", async () => {
    const policy = { ...DEMO_POLICIES.uk, notify_above: 1000, approval_above: 2000 };
    const id = await ask({ policy });
    expect(statusOf(id)).toBe("waiting");
    expect(last(id).type).toBe("approval.requested");
    expect(pending(id)).toMatchObject({
      action: { merchant: "Test Knitwear", quantity: 1, amount: { amount_minor: 4500 } },
      reason: expect.stringMatching(/not on the list.*over 20\.00 GBP/),
    });
    const left = Date.parse(pending(id).expires_at ?? "") - Date.now();
    expect(left).toBeGreaterThan(ANSWER_MS - 5000);
    expect(left).toBeLessThanOrEqual(ANSWER_MS);
    expect(charged).toEqual([]);
  });

  it("the run stops, as before, when there is no way to ask one", async () => {
    const id = await ask({ askPeople: false });
    expect(statusOf(id)).toBe("blocked");
    expect(trail(id).some((e) => e.type === "approval.requested")).toBe(false);
  });

  it("the log alone is enough to carry on from", async () => {
    let live: RunState | undefined;
    const id = await ask({
      onState: (s) => {
        live = structuredClone(s);
      },
    });
    const { state, region, mode } = rebuild(id, trail(id));
    expect({ region, mode }).toEqual({ region: "uk", mode: "sandbox" });
    expect(state).toEqual({ ...live, waiting: false });
  });
});

describe("yes", () => {
  it("buys it, once, and the record names the approval", async () => {
    const id = await ask();
    const { approval_id } = pending(id);
    expect(await say(answerer(), id, "yes")).toBe(202);
    expect(statusOf(id)).toBe("completed");
    expect(charged.map((c) => c.amount_minor)).toEqual([4500]);
    expect(trail(id).map((e) => e.seq)).toEqual(trail(id).map((_, i) => i));
    const allowed = trail(id)
      .filter((e) => e.type === "guardian.evaluated")
      .at(-1);
    expect(allowed?.payload).toMatchObject({ verdict: "allow", approval_id });
  });

  it("ends a human run with the shop's link", async () => {
    const policy = { ...DEMO_POLICIES.uk, notify_above: 1000, approval_above: 2000 };
    const id = await ask({ policy }, "human");
    await say(answerer({ policy }), id, "yes");
    expect(last(id).payload).toMatchObject({ outcome: "handed_off" });
    expect(charged).toEqual([]);
  });

  it("said twice at once still buys one", async () => {
    const id = await ask();
    const one = answerer();
    const statuses = await Promise.all([say(one, id, "yes"), say(one, id, "yes")]);
    expect(statuses.sort()).toEqual([202, 409]);
    expect(charged).toHaveLength(1);
  });

  // Within one server the first answer is taken before the second is looked at. Two
  // servers on one database can both look first, and only the database can decide.
  it("loses to an answer given through another server a moment before", async () => {
    const id = await ask();
    const request = { approval_id: pending(id).approval_id, answer: "yes" as const };
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockImplementation(() => {
      // Read after the run was seen waiting, and before this answer claims it.
      db.update(runs).set({ status: "running" }).run();
      return now;
    });
    const reply = await answerer()(id, { ...request, passcode: PASSCODE });
    clock.mockRestore();
    await reply.work;
    expect(reply.status).toBe(409);
    expect(charged).toEqual([]);
  });

  it("goes ahead at a lower price", async () => {
    const id = await ask();
    price = 4400;
    await say(answerer(), id, "yes");
    expect(charged.map((c) => c.amount_minor)).toEqual([4400]);
  });

  it("is not a yes to a higher price, even by a penny", async () => {
    const id = await ask();
    price = 4501;
    await say(answerer(), id, "yes");
    expect(charged).toEqual([]);
    expect(statusOf(id)).toBe("blocked");
    expect(last(id).payload).toMatchObject({ reason: expect.stringMatching(/45\.00.*45\.01/) });
  });

  it("is not a yes to two of them", async () => {
    const id = await ask();
    await say(answerer({ llm: new Model(2) }), id, "yes");
    expect(charged).toEqual([]);
    expect(statusOf(id)).toBe("blocked");
  });

  it("can't overrule a check that fails", async () => {
    const id = await ask();
    const policy = { ...DEMO_POLICIES.uk, blocked_terms: ["jumper"] };
    await say(answerer({ policy }), id, "yes");
    expect(charged).toEqual([]);
    expect(last(id).payload).toMatchObject({ blocked_by: "guardian", rule: "category_rules" });
  });
});

describe("refresh", () => {
  it("looks the price up again, asks again, and starts the clock again", async () => {
    const id = await ask();
    const before = pending(id);
    price = 4600;
    const model = new Model();
    const one = answerer({ llm: model });
    expect(await say(one, id, "refresh", "")).toBe(202);
    expect(statusOf(id)).toBe("waiting");
    expect(pending(id).action.amount.amount_minor).toBe(4600);
    expect(pending(id).approval_id).not.toBe(before.approval_id);
    expect(model.asks).toBe(0); // no model involved, so it costs nothing

    // A yes to the old question is not a yes to the new one.
    const old = { approval_id: before.approval_id, answer: "yes" as const, passcode: PASSCODE };
    expect((await one(id, old)).status).toBe(409);
    await say(one, id, "yes");
    expect(charged.map((c) => c.amount_minor)).toEqual([4600]);
  });

  it("stops the run when the new price is out of bounds", async () => {
    const id = await ask();
    price = 9000;
    await say(answerer(), id, "refresh");
    expect(last(id).payload).toMatchObject({ rule: "stale_quote_guard" });
    expect(statusOf(id)).toBe("blocked");
  });

  it("carries on by itself if nobody needs asking any more", async () => {
    const policy = {
      ...DEMO_POLICIES.uk,
      allowed_merchant_domains: ["knitwear.example"],
      approval_above: 4499,
      notify_above: 0,
    };
    const id = await ask({ policy });
    price = 4400;
    await say(answerer({ policy }), id, "refresh");
    expect(statusOf(id)).toBe("completed");
    expect(charged.map((c) => c.amount_minor)).toEqual([4400]);
  });
});

describe("no", () => {
  it("buys nothing", async () => {
    const id = await ask();
    await say(answerer(), id, "no");
    expect(statusOf(id)).toBe("blocked");
    expect(last(id).payload).toMatchObject({ blocked_by: "approval_denied" });
    expect(charged).toEqual([]);
  });

  it("is what silence means", async () => {
    const id = await ask();
    const deadline = Date.parse(pending(id).expires_at ?? "");
    expect(await closeUnansweredRuns(db, deadline - 1)).toEqual([]);
    // Waiting for you isn't being abandoned.
    expect(await closeAbandonedRuns(db, Date.now() + IDLE_MS * 9)).toEqual([]);
    expect(await closeUnansweredRuns(db, deadline)).toEqual([id]);
    expect(last(id).payload).toMatchObject({ blocked_by: "approval_timeout" });
    expect(statusOf(id)).toBe("blocked");
  });

  it("is what a late yes means", async () => {
    const id = await ask();
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + ANSWER_MS });
    try {
      expect(await say(answerer(), id, "yes")).toBe(409);
      expect(await say(answerer(), id, "refresh")).toBe(409);
    } finally {
      vi.useRealTimers();
    }
    expect(last(id).payload).toMatchObject({ blocked_by: "approval_timeout" });
    expect(charged).toEqual([]);
  });
});

describe("the passcode", () => {
  it.each<Words>(["yes", "no"])("is needed for a %s", async (word) => {
    const id = await ask();
    const one = answerer();
    expect(await say(one, id, word, "")).toBe(403);
    expect(await say(one, id, word, "wrong")).toBe(403);
    expect(statusOf(id)).toBe("waiting");
    expect(charged).toEqual([]);
  });

  it("stops working for a run after five wrong tries, even with a refresh between", async () => {
    const id = await ask();
    const one = answerer();
    for (let i = 0; i < 5; i++) expect(await say(one, id, "yes", `guess ${i}`)).toBe(403);
    await say(one, id, "refresh");
    expect(await say(one, id, "yes")).toBe(403);
    expect(charged).toEqual([]);
  });

  it("is written down nowhere", async () => {
    const said: unknown[] = [];
    const spies = (["log", "warn", "error"] as const).map((k) =>
      vi.spyOn(console, k).mockImplementation((...a) => void said.push(a)),
    );
    const id = await ask();
    const one = answerer();
    await say(one, id, "yes", `${PASSCODE}?`);
    await say(one, id, "yes");
    for (const s of spies) s.mockRestore();
    const everything = JSON.stringify([
      trail(id),
      db.select().from(runs).all(),
      db.select().from(auditRecords).all(),
      said,
    ]);
    expect(everything).not.toContain(PASSCODE);
  });
});

describe("over the web", () => {
  const post = (path: string, body: object, approverPasscode: string | null = PASSCODE) => {
    const { llm, payments } = deps();
    return createApp({ db, llm, payments, sources, approverPasscode }).request(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  };
  const yes = (runId: string) => ({
    approval_id: pending(runId).approval_id,
    answer: "yes",
    passcode: PASSCODE,
  });

  it("answers, and never repeats the passcode back", async () => {
    const id = await ask();
    const wrong = await post(`/runs/${id}/approval`, { ...yes(id), passcode: "secret guess" });
    expect(wrong.status).toBe(403);
    expect(await wrong.text()).not.toContain("secret guess");
    const malformed = await post(`/runs/${id}/approval`, { ...yes(id), answer: "maybe" });
    expect(malformed.status).toBe(400);
    expect(await malformed.text()).not.toContain(PASSCODE);
    expect((await post(`/runs/${id}/approval`, yes(id))).status).toBe(202);
    await vi.waitFor(() => expect(statusOf(id)).toBe("completed"));
  });

  it("turns away an answer meant for another run, or for none", async () => {
    const [one, two] = [await ask(), await ask()];
    expect((await post(`/runs/${one}/approval`, yes(two))).status).toBe(409);
    expect((await post("/runs/nope/approval", yes(two))).status).toBe(404);
    expect(statusOf(one)).toBe("waiting");
  });

  it("has nobody to ask when no passcode is set", async () => {
    const id = await ask();
    expect((await post(`/runs/${id}/approval`, yes(id), null)).status).toBe(503);
    const res = await post("/runs", { brief: "a jumper", mode: "sandbox" }, null);
    const { run_id } = (await res.json()) as { run_id: string };
    await vi.waitFor(() => expect(statusOf(run_id)).toBe("blocked"));
  });
});
