import type Anthropic from "@anthropic-ai/sdk";
import type { Event } from "@openhouse/schema";
import { beforeEach, describe, expect, it } from "vitest";
import { type Db, createInMemoryDb } from "../db.js";
import { events } from "../db/schema.js";
import { FakePaymentHandler } from "../payments/handler.js";
import { aListing } from "../sources/__fixtures__/listing.js";
import type { LiveSources } from "../sources/index.js";
import type { LlmClient, LlmRequest } from "./llm.js";
import { NO_REASON_GIVEN } from "./roles.js";
import { startRun } from "./run.js";

// A scripted model. The pipeline is driven entirely through the LlmClient seam,
// so the whole run — including the Treasurer's tool loop — executes with no API
// key, no network and no spend.
class ScriptedLlm implements LlmClient {
  public readonly calls: string[] = [];
  private toolTurn = 0;

  constructor(
    private readonly opts: {
      /** null scripts an Analyst that declines every candidate. */
      chosenId: string | null;
      rejected?: Array<{ product_id: string; reason: string }>;
      /** Simulate the Treasurer never calling a tool. */
      refuseToBuy?: boolean;
      /** What the Treasurer asks for, when it is not simply one of the chosen. */
      buys?: { ref?: string; quantity?: number };
    },
  ) {}

  async parse<T>(req: LlmRequest & { schema: { parse: (v: unknown) => T } }): Promise<T> {
    this.calls.push(req.role);
    if (req.role === "intent") {
      return {
        item: "wool jumper",
        constraints: [],
        preferences: ["warm"],
        budget_minor: 5000,
      } as T;
    }
    return {
      chosen_product_id: this.opts.chosenId === null ? null : quoteIdFor(this.opts.chosenId),
      score: 88,
      rationale:
        this.opts.chosenId === null
          ? "Neither candidate is a jumper warm enough for the brief."
          : "Warmest option within budget, and the only one in merino.",
      criteria: [{ name: "warmth", weight: 0.6 }],
      alternatives_rejected: (this.opts.rejected ?? []).map((r) => ({
        product_id: quoteIdFor(r.product_id),
        reason: r.reason,
        score: 40,
      })),
    } as T;
  }

  async complete(req: LlmRequest): Promise<Anthropic.Message> {
    this.calls.push(req.role);
    if (req.role === "scout") return scoutTurn(req);
    if (this.opts.refuseToBuy) return msg("end_turn", []);

    if (req.tools?.some((t) => "name" in t && t.name === "hand_off_checkout")) {
      if (this.toolTurn++ > 0) return msg("end_turn", []);
      const quote_id = quoteIdFor(this.opts.buys?.ref ?? this.opts.chosenId ?? "");
      return msg("tool_use", [
        { type: "tool_use", id: "h1", name: "hand_off_checkout", input: { quote_id } },
      ]);
    }

    // Turn 1 opens the session, turn 2 pays for it, turn 3 stops.
    this.toolTurn++;
    if (this.toolTurn === 1) {
      return msg("tool_use", [
        {
          type: "tool_use",
          id: "tu_1",
          name: "create_checkout_session",
          input: {
            quote_id: quoteIdFor(this.opts.buys?.ref ?? this.opts.chosenId ?? ""),
            quantity: this.opts.buys?.quantity ?? 1,
          },
        },
      ]);
    }
    if (this.toolTurn === 2) {
      const sessionId = lastSessionId ?? "";
      return msg("tool_use", [
        {
          type: "tool_use",
          id: "tu_2",
          name: "complete_checkout_session",
          input: { checkout_session_id: sessionId },
        },
      ]);
    }
    return msg("end_turn", [{ type: "text", text: "Bought it.", citations: null }]);
  }
}

// Search once, then nominate every quote that came back.
function scoutTurn(req: LlmRequest): Anthropic.Message {
  const last = req.messages.at(-1)?.content;
  const result = Array.isArray(last) ? last.find((b) => b.type === "tool_result") : undefined;
  if (!result) {
    return msg("tool_use", [
      { type: "tool_use", id: "s1", name: "search_catalog", input: { query: "wool jumper" } },
    ]);
  }
  const found = JSON.parse(String((result as { content?: unknown }).content));
  const quote_ids = found.quotes.map((q: { quote_id: string }) => q.quote_id);
  return msg("tool_use", [{ type: "tool_use", id: "s2", name: "nominate", input: { quote_ids } }]);
}

// The scripted Treasurer needs the session id the first tool call produced.
let lastSessionId: string | null = null;

// Quote ids are minted per run, so tests name a product and look its quote up.
const quoteIds = new Map<string, string>();
const quoteIdFor = (ref: string) => quoteIds.get(ref) ?? ref;

function capture(e: Event): void {
  if (e.type === "scout.candidate_added") {
    quoteIds.set(e.payload.quote.product_ref, e.payload.quote.quote_id);
  }
  if (e.type === "treasurer.checkout_created") lastSessionId = e.payload.checkout_session_id;
}

function msg(stop: string, content: unknown[]): Anthropic.Message {
  return {
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "test",
    content: content as Anthropic.ContentBlock[],
    stop_reason: stop as Anthropic.Message["stop_reason"],
    stop_sequence: null,
    usage: { input_tokens: 10, output_tokens: 5 } as Anthropic.Usage,
  } as Anthropic.Message;
}

// What the stores "answer". The dollar one has slipped past the currency filter,
// as really happens.
const sources: LiveSources = {
  searchCatalog: async () => [
    aListing({ product_ref: "uk:jumper", title: "Merino wool jumper", minor: 4500 }),
    aListing({ product_ref: "uk:jumper2", title: "Lambswool jumper", minor: 3800 }),
    aListing({ product_ref: "us:jumper", title: "Wool jumper", minor: 4000, currency: "USD" }),
  ],
  readPage: async () => [],
};
const nothingFound: LiveSources = { searchCatalog: async () => [], readPage: async () => [] };

function typesOf(db: Db, runId: string): string[] {
  return db
    .select()
    .from(events)
    .all()
    .filter((e) => e.runId === runId)
    .sort((a, b) => a.seq - b.seq)
    .map((e) => e.type);
}

function blockedPayload(db: Db, runId: string): { reason: string; blocked_by: string } {
  const row = db
    .select()
    .from(events)
    .all()
    .find((e) => e.runId === runId && e.type === "run.blocked");
  return JSON.parse(row?.payloadJson ?? "{}");
}

let db: Db;
beforeEach(() => {
  db = createInMemoryDb();
  lastSessionId = null;
  quoteIds.clear();
});

describe("startRun — happy path", () => {
  it("completes a purchase and records the full lifecycle in order", async () => {
    const llm = new ScriptedLlm({
      chosenId: "uk:jumper",
      rejected: [{ product_id: "uk:jumper2", reason: "Lambswool, not merino — less warm." }],
    });

    // Capture the session id the create tool produced, so the scripted second
    // turn can pay for it.
    const result = await startRun({
      db,
      llm,
      payments: new FakePaymentHandler(),
      sources,
      brief: "a warm wool jumper under £50",
      region: "uk",
      mode: "sandbox",
      listener: capture,
    });

    expect(result.status).toBe("completed");
    expect(typesOf(db, result.runId)).toEqual([
      "run.created",
      "brief.parsed",
      "scout.source_queried",
      "scout.candidate_added",
      "scout.candidate_added",
      "analyst.shortlisted",
      "analyst.decided",
      "treasurer.store_checked",
      "treasurer.checkout_created",
      "treasurer.payment_authorized",
      "run.completed",
    ]);
  });

  it("records the run's region and currency on its first event", async () => {
    const llm = new ScriptedLlm({ chosenId: "uk:jumper" });
    const { runId } = await startRun({
      db,
      llm,
      payments: new FakePaymentHandler(),
      sources,
      brief: "a warm wool jumper",
      region: "uk",
      mode: "sandbox",
      listener: capture,
    });

    const first = db
      .select()
      .from(events)
      .all()
      .find((e) => e.runId === runId && e.seq === 0);
    expect(JSON.parse(first?.payloadJson ?? "{}")).toMatchObject({ region: "uk", currency: "GBP" });
  });

  // The region is a hard boundary, not a ranking preference: a USD product must
  // never reach a GBP run, because the Treasurer could not settle it.
  it("never shows the agent a product from another currency", async () => {
    const llm = new ScriptedLlm({ chosenId: "uk:jumper" });
    const { runId } = await startRun({
      db,
      llm,
      payments: new FakePaymentHandler(),
      sources,
      brief: "a warm wool jumper",
      region: "uk",
      mode: "sandbox",
      listener: capture,
    });

    const candidates = db
      .select()
      .from(events)
      .all()
      .filter((e) => e.runId === runId && e.type === "scout.candidate_added")
      .map((e) => JSON.parse(e.payloadJson).quote.product_ref);
    expect(candidates).not.toContain("us:jumper");
    expect(candidates).toHaveLength(2);
  });

  it("carries the analyst's rationale and rejections into the trail verbatim", async () => {
    const llm = new ScriptedLlm({
      chosenId: "uk:jumper",
      rejected: [{ product_id: "uk:jumper2", reason: "Lambswool, not merino — less warm." }],
    });
    const { runId } = await startRun({
      db,
      llm,
      payments: new FakePaymentHandler(),
      sources,
      brief: "a warm wool jumper",
      region: "uk",
      mode: "sandbox",
      listener: capture,
    });

    const decided = db
      .select()
      .from(events)
      .all()
      .find((e) => e.runId === runId && e.type === "analyst.decided");
    const payload = JSON.parse(decided?.payloadJson ?? "{}");
    expect(payload.rationale).toContain("merino");
    expect(payload.alternatives_rejected).toHaveLength(1);
    expect(payload.alternatives_rejected[0].reason).toContain("Lambswool");
  });
});

describe("what the Analyst left out", () => {
  const rejections = async (rejected: Array<{ product_id: string; reason: string }>) => {
    const { runId } = await startRun({
      db,
      llm: new ScriptedLlm({ chosenId: "uk:jumper", rejected }),
      payments: new FakePaymentHandler(),
      sources,
      brief: "a warm wool jumper",
      region: "uk",
      mode: "sandbox",
      listener: capture,
    });
    const row = db
      .select()
      .from(events)
      .all()
      .find((e) => e.runId === runId && e.type === "analyst.decided");
    return JSON.parse(row?.payloadJson ?? "{}").alternatives_rejected;
  };

  it("records a candidate passed over in silence as exactly that", async () => {
    expect(await rejections([])).toEqual([
      expect.objectContaining({
        quote_id: quoteIdFor("uk:jumper2"),
        score: null,
        reason: NO_REASON_GIVEN,
      }),
    ]);
  });

  it("never lists the chosen item, or one item twice, among the rejected", async () => {
    const twice = { product_id: "uk:jumper2", reason: "thinner" };
    const found = await rejections([{ product_id: "uk:jumper", reason: "?" }, twice, twice]);
    expect(found).toHaveLength(1);
    expect(found[0].reason).toBe("thinner");
  });
});

describe("startRun — failure paths", () => {
  it("blocks rather than throwing when nothing matches the brief", async () => {
    const empty = createInMemoryDb();
    const llm = new ScriptedLlm({ chosenId: "nope" });
    const result = await startRun({
      db: empty,
      llm,
      payments: new FakePaymentHandler(),
      sources: nothingFound,
      brief: "a warm wool jumper",
      region: "uk",
      mode: "sandbox",
      listener: capture,
    });

    expect(result.status).toBe("blocked");
    expect(typesOf(empty, result.runId)).toEqual([
      "run.created",
      "brief.parsed",
      "scout.source_queried",
      "run.blocked",
    ]);
    expect(blockedPayload(empty, result.runId).blocked_by).toBe("no_suitable_candidate");
  });

  // The coffee-for-a-dutch-oven bug: an Analyst that could only ever choose
  // bought the least bad of a list of wrong things. Declining must stop the run
  // before the Treasurer — no checkout session, no payment.
  it("buys nothing when the analyst declines every candidate", async () => {
    const llm = new ScriptedLlm({
      chosenId: null,
      rejected: [
        { product_id: "uk:jumper", reason: "Merino, but a summer weight." },
        { product_id: "uk:jumper2", reason: "Thin lambswool." },
        { product_id: "uk:invented", reason: "Never offered — must be dropped." },
      ],
    });
    const result = await startRun({
      db,
      llm,
      payments: new FakePaymentHandler(),
      sources,
      brief: "a warm wool jumper",
      region: "uk",
      mode: "sandbox",
      listener: capture,
    });

    expect(result.status).toBe("blocked");
    expect(llm.calls).toEqual(["intent", "scout", "scout", "analyst"]);
    expect(typesOf(db, result.runId).slice(-3)).toEqual([
      "analyst.shortlisted",
      "analyst.declined",
      "run.blocked",
    ]);

    const declined = db
      .select()
      .from(events)
      .all()
      .find((e) => e.runId === result.runId && e.type === "analyst.declined");
    const payload = JSON.parse(declined?.payloadJson ?? "{}");
    expect(payload.reason).toContain("Neither candidate");
    expect(payload.candidates_rejected.map((r: { quote_id: string }) => r.quote_id)).toEqual([
      quoteIdFor("uk:jumper"),
      quoteIdFor("uk:jumper2"),
    ]);

    const blocked = blockedPayload(db, result.runId);
    expect(blocked.blocked_by).toBe("no_suitable_candidate");
    expect(blocked.reason).toContain("Neither candidate");
  });

  // A model that names a product nobody offered has not made an actionable
  // decision. Substituting our own pick would put our judgment in the trail
  // under the Analyst's name.
  it("fails the run when the analyst chooses a product that was never offered", async () => {
    const llm = new ScriptedLlm({ chosenId: "uk:does-not-exist" });
    const result = await startRun({
      db,
      llm,
      payments: new FakePaymentHandler(),
      sources,
      brief: "a warm wool jumper",
      region: "uk",
      mode: "sandbox",
      listener: capture,
    });

    expect(result.status).toBe("failed");
    const blocked = db
      .select()
      .from(events)
      .all()
      .find((e) => e.runId === result.runId && e.type === "run.blocked");
    expect(JSON.parse(blocked?.payloadJson ?? "{}").reason).toMatch(/unknown product/);
  });

  it("blocks when the treasurer finishes without paying", async () => {
    const llm = new ScriptedLlm({ chosenId: "uk:jumper", refuseToBuy: true });
    const result = await startRun({
      db,
      llm,
      payments: new FakePaymentHandler(),
      sources,
      brief: "a warm wool jumper",
      region: "uk",
      mode: "sandbox",
      listener: capture,
    });

    expect(result.status).toBe("blocked");
    expect(typesOf(db, result.runId)).toContain("run.blocked");
    expect(typesOf(db, result.runId)).not.toContain("run.completed");
  });
});

// From the 2026-12-28 audit: the trail could say one thing had been bought when
// another had, and could not be matched to the processor.
describe("the trail tells the truth about the purchase", () => {
  const payloadOf = (runId: string, type: string) =>
    JSON.parse(
      db
        .select()
        .from(events)
        .all()
        .find((e) => e.runId === runId && e.type === type)?.payloadJson ?? "{}",
    );
  const go = (llm: ScriptedLlm, payments = new FakePaymentHandler()) =>
    startRun({
      db,
      llm,
      payments,
      sources,
      brief: "a wool jumper",
      region: "uk",
      mode: "sandbox",
      listener: capture,
    });

  it("reports what was paid for, not what the analyst decided", async () => {
    const { runId } = await go(new ScriptedLlm({ chosenId: "uk:jumper", buys: { quantity: 10 } }));
    expect(payloadOf(runId, "run.completed")).toMatchObject({
      quantity: 10,
      amount: { amount_minor: 45000, currency: "GBP" },
    });
  });

  it("refuses to check out a quote the analyst did not choose", async () => {
    const llm = new ScriptedLlm({ chosenId: "uk:jumper", buys: { ref: "uk:jumper2" } });
    const result = await go(llm);
    expect(result.status).toBe("blocked");
    expect(typesOf(db, result.runId)).not.toContain("treasurer.checkout_created");
  });

  it("records the processor's payment id and the order id separately", async () => {
    const payments = new FakePaymentHandler();
    const { runId } = await go(new ScriptedLlm({ chosenId: "uk:jumper" }), payments);
    const paid = payloadOf(runId, "treasurer.payment_authorized");
    expect(paid.payment_id).toMatch(/^pi_/);
    expect(paid.order_id).toMatch(/^order_/);
  });

  it("pays the price that was quoted, with no stored product to look it up in", async () => {
    const { runId } = await go(new ScriptedLlm({ chosenId: "uk:jumper" }));
    expect(payloadOf(runId, "treasurer.payment_authorized").amount).toEqual({
      amount_minor: 4500,
      currency: "GBP",
    });
  });
});

describe("the two endings", () => {
  let charges = 0;
  let trail: Event[] = [];
  beforeEach(() => {
    charges = 0;
    trail = [];
  });
  const go = (mode: "human" | "sandbox", readPage: LiveSources["readPage"], buys = {}) =>
    startRun({
      db,
      llm: new ScriptedLlm({ chosenId: "uk:jumper", buys }),
      payments: {
        id: "spy",
        charge: async () => {
          charges++;
          return { ok: true, payment_id: "pi_spy" };
        },
      },
      sources: { ...sources, readPage },
      brief: "a wool jumper",
      region: "uk",
      mode,
      listener: (e) => {
        capture(e);
        trail.push(e);
      },
    });
  const find = (type: Event["type"]) => trail.find((e) => e.type === type)?.payload;
  const inEuros = async () => [aListing({ minor: 4899, currency: "EUR" })];

  it("ends a human run with the shop's own link, and pays nothing", async () => {
    const { status } = await go("human", async () => [aListing({ minor: 4500 })]);
    expect(status).toBe("completed");
    expect(find("treasurer.checkout_handed_off")).toMatchObject({
      url: "https://knitwear.example/buy/1:1",
      url_kind: "checkout",
      quantity: 1,
    });
    expect(find("run.completed")).toMatchObject({ outcome: "handed_off" });
    expect(charges).toBe(0);
  });

  it("still hands a human the link when the currency differs, having said so", async () => {
    await go("human", inEuros);
    expect(find("treasurer.store_checked")).toMatchObject({
      result: "currency_differs",
      store_price: { amount_minor: 4899, currency: "EUR" },
    });
    expect(find("treasurer.checkout_handed_off")).toBeDefined();
  });

  it("stops a sandbox run when the shop's price is not the quoted one", async () => {
    const { status } = await go("sandbox", inEuros);
    expect(status).toBe("blocked");
    expect(find("run.blocked")).toMatchObject({ blocked_by: "store_price_mismatch" });
    expect(charges).toBe(0);
  });

  it("doesn't mistake an unreadable shop page for a match", async () => {
    await go("human", async () => {
      throw new Error("the site answered 403");
    });
    expect(find("treasurer.store_checked")).toMatchObject({ result: "unknown", store_price: null });
  });

  it("won't hand over a quote the analyst did not choose", async () => {
    const { status } = await go("human", async () => [], { ref: "uk:jumper2" });
    expect(status).toBe("blocked");
    expect(find("treasurer.checkout_handed_off")).toBeUndefined();
  });
});

describe("the guardian seam", () => {
  // W4 adds withGuardian here. Proving middleware wraps the payment-touching
  // tools now means that change is a one-line edit at the assembly site.
  it("routes every tool call through the middleware chain", async () => {
    const seen: string[] = [];
    const llm = new ScriptedLlm({ chosenId: "uk:jumper" });

    await startRun({
      db,
      llm,
      payments: new FakePaymentHandler(),
      sources,
      brief: "a warm wool jumper",
      region: "uk",
      mode: "sandbox",
      listener: capture,
      middleware: [
        (tool) => ({
          ...tool,
          handler: async (input, ctx) => {
            seen.push(tool.name);
            return tool.handler(input, ctx);
          },
        }),
      ],
    });

    expect(seen).toEqual(["create_checkout_session", "complete_checkout_session"]);
  });
});
