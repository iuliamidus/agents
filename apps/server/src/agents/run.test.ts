import type Anthropic from "@anthropic-ai/sdk";
import { type Event, type FreshPrice, QUOTE_DESCRIPTION_MAX } from "@openhouse/schema";
import { beforeEach, describe, expect, it } from "vitest";
import { type Db, createInMemoryDb } from "../db.js";
import { events, auditRecords } from "../db/schema.js";
import { DEMO_POLICIES } from "../guardian/policies.js";
import { type ChargeInput, FakePaymentHandler, type PaymentResult } from "../payments/handler.js";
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
  /** The first thing each role was told. */
  public readonly told: Record<string, string> = {};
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
      /** What the shopper said they would spend. */
      budget?: number | null;
      /** What the request says about new or second-hand. */
      condition?: "new" | "secondhand" | "any" | null;
      caveat?: string | null;
    },
  ) {}

  async parse<T>(req: LlmRequest & { schema: { parse: (v: unknown) => T } }): Promise<T> {
    this.calls.push(req.role);
    this.told[req.role] ??= String(req.messages[0]?.content);
    if (req.role === "intent") {
      return {
        item: "wool jumper",
        constraints: [],
        preferences: ["warm"],
        budget_minor: this.opts.budget === undefined ? 5000 : this.opts.budget,
        condition: this.opts.condition ?? null,
      } as T;
    }
    return {
      chosen_product_id: this.opts.chosenId === null ? null : quoteIdFor(this.opts.chosenId),
      score: 88,
      rationale:
        this.opts.chosenId === null
          ? "Neither candidate is a jumper warm enough for the brief."
          : "Warmest option within budget, and the only one in merino.",
      caveat: this.opts.caveat ?? null,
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
    this.told[req.role] ??= String(req.messages[0]?.content);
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
  // The shop's own page agrees with the jumper the tests choose.
  askShop: async () => null,
  readPage: async () => [aListing({ minor: 4500 })],
  requote: async (quote) => priceNow(quote.price.amount_minor),
};
const nothingFound: LiveSources = { ...sources, searchCatalog: async () => [] };

const priceNow = (amount_minor: number): FreshPrice => ({
  status: "fetched",
  price: { amount_minor, currency: "GBP" },
  availability: "in_stock",
  fetched_at: new Date().toISOString(),
});

// The demo limits, for someone who has approved the test shop.
const policy = { ...DEMO_POLICIES.uk, allowed_merchant_domains: ["knitwear.example"] };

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
      policy,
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
      "guardian.requoted",
      "guardian.evaluated",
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
      policy,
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

  it("tells everyone who chooses about saved preferences, and records them", async () => {
    const shopper = {
      shopping_for: "women" as const,
      size: "UK 12",
      notes: null,
      new_only: false,
    };
    const go = async (over: object) => {
      const llm = new ScriptedLlm({ chosenId: "uk:jumper" });
      const { runId } = await startRun({
        db,
        llm,
        payments: new FakePaymentHandler(),
        sources,
        policy,
        brief: "a warm wool jumper",
        region: "uk",
        mode: "sandbox",
        listener: capture,
        ...over,
      });
      const first = db
        .select()
        .from(events)
        .all()
        .find((e) => e.runId === runId && e.seq === 0);
      return { told: llm.told, recorded: JSON.parse(first?.payloadJson ?? "{}").shopper };
    };

    const { told, recorded } = await go({ shopper });
    for (const role of ["intent", "scout", "analyst"]) {
      expect(told[role]).toContain("Shopping for: women");
      expect(told[role]).toContain("Size: UK 12");
      expect(told[role]).not.toContain("Likes");
    }
    expect(told.treasurer).not.toContain("UK 12");
    expect(recorded).toEqual(shopper);

    // Nothing saved: the request goes through exactly as it was typed.
    const plain = await go({});
    expect(plain.told.intent).toBe("a warm wool jumper");
    expect(plain.recorded).toBeNull();
  });

  it.each([
    // [the request, the saved setting, what the search is held to]
    [null, true, "new"],
    [null, false, null],
    ["secondhand", true, "secondhand"],
    ["any", true, null],
    ["new", false, "new"],
  ] as const)("asked for %s with new only %s, looks for %s", async (condition, new_only, held) => {
    const llm = new ScriptedLlm({ chosenId: "uk:jumper", condition, caveat: " It is pre-owned. " });
    const { runId } = await startRun({
      db,
      llm,
      payments: new FakePaymentHandler(),
      sources,
      policy,
      brief: "a warm wool jumper",
      region: "uk",
      mode: "sandbox",
      listener: capture,
      shopper: { shopping_for: null, size: null, notes: null, new_only },
    });
    const payload = (type: string) =>
      JSON.parse(
        db
          .select()
          .from(events)
          .all()
          .find((e) => e.runId === runId && e.type === type)?.payloadJson ?? "{}",
      );
    expect(payload("brief.parsed").intent.condition).toBe(held);
    expect(payload("analyst.decided").caveat).toBe("It is pre-owned.");
    // Applied by code, so nothing is added to what the models read.
    expect(llm.told.intent).toBe("a warm wool jumper");
  });

  it("tells the Analyst when we cut a description short, so it isn't read as silence", async () => {
    const llm = new ScriptedLlm({ chosenId: "uk:jumper" });
    await startRun({
      db,
      llm,
      payments: new FakePaymentHandler(),
      sources: {
        ...sources,
        searchCatalog: async () => [
          aListing({ product_ref: "uk:jumper", description: "x".repeat(QUOTE_DESCRIPTION_MAX) }),
          aListing({ product_ref: "uk:short", description: "All of it." }),
        ],
      },
      policy,
      brief: "a warm wool jumper",
      region: "uk",
      mode: "sandbox",
      listener: capture,
    });
    const { candidates } = JSON.parse(llm.told.analyst ?? "");
    expect(
      candidates.map((c: { description_cut_short: boolean }) => c.description_cut_short),
    ).toEqual([true, false]);
  });

  it("gives the Analyst prices and the budget written in full, not in pence", async () => {
    const llm = new ScriptedLlm({ chosenId: "uk:jumper" });
    await startRun({
      db,
      llm,
      payments: new FakePaymentHandler(),
      sources: {
        ...sources,
        searchCatalog: async () => [
          aListing({
            product_ref: "uk:jumper",
            price: { amount_minor: 4000, currency: "GBP" },
          }),
        ],
      },
      policy,
      brief: "a warm wool jumper",
      region: "uk",
      mode: "sandbox",
      listener: capture,
    });
    const { intent, candidates } = JSON.parse(llm.told.analyst ?? "");
    expect(candidates[0]).toMatchObject({ price: "£40.00" });
    expect(candidates[0]).not.toHaveProperty("price_minor");
    expect(intent.budget).toMatch(/^£\d+\.\d\d$/);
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
      policy,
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
      policy,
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
      policy,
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
      policy,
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
      policy,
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
      policy,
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
      policy,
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
      policy,
      brief: "a wool jumper",
      region: "uk",
      mode: "sandbox",
      listener: capture,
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
      policy,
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

  it.each([
    ["currency", inEuros],
    ["price", async () => [aListing({ minor: 4899 })]],
  ])("has the Guardian refuse a sandbox run when the shop shows another %s", async (_, page) => {
    const { status } = await go("sandbox", page);
    expect(status).toBe("blocked");
    expect(find("guardian.evaluated")).toMatchObject({ verdict: "deny" });
    expect(find("run.blocked")).toMatchObject({
      blocked_by: "guardian",
      rule: "stale_quote_guard",
    });
    // The refusal is on the permanent record, not only in the event log.
    expect(db.select().from(auditRecords).all()).toHaveLength(1);
    expect(find("treasurer.checkout_created")).toBeUndefined();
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

describe("the Guardian at the door", () => {
  let trail: Event[] = [];
  let charged: ChargeInput[] = [];
  let minted: number[] = [];
  beforeEach(() => {
    trail = [];
    charged = [];
    minted = [];
  });
  type PayloadOf<T> = Extract<Event, { type: T }>["payload"];
  const find = <T extends Event["type"]>(type: T) =>
    trail.find((e) => e.type === type)?.payload as PayloadOf<T> | undefined;
  const kinds = () =>
    db
      .select()
      .from(auditRecords)
      .all()
      .map((r) => r.kind);
  const outcome = () => {
    const last = db.select().from(auditRecords).all().at(-1);
    return JSON.parse(last?.recordJson ?? "{}").outcome;
  };

  interface Case {
    mode?: "human" | "sandbox";
    llm?: Partial<ConstructorParameters<typeof ScriptedLlm>[0]>;
    now?: () => Promise<FreshPrice>;
    pay?: () => Promise<PaymentResult>;
    page?: LiveSources["readPage"];
    policy?: Partial<typeof policy>;
  }
  const go = async (c: Case = {}) => {
    const llm = new ScriptedLlm({ chosenId: "uk:jumper", ...c.llm });
    const result = await startRun({
      db,
      llm,
      payments: {
        id: "spy",
        charge: async (input) => {
          charged.push(input);
          return c.pay ? c.pay() : { ok: true, payment_id: "pi_spy" };
        },
      },
      tokens: {
        id: "spy",
        mint: async ({ maxAmountMinor }) => {
          minted.push(maxAmountMinor);
          return "spt_spy";
        },
      },
      sources: {
        ...sources,
        requote: c.now ?? sources.requote,
        readPage: c.page ?? sources.readPage,
      },
      policy: { ...policy, ...c.policy },
      brief: "a wool jumper",
      region: "uk",
      mode: c.mode ?? "sandbox",
      listener: (e) => {
        capture(e);
        trail.push(e);
      },
    });
    return { ...result, turns: llm.calls.filter((r) => r === "treasurer").length };
  };

  // Both used to use the price Scout saw.
  it("charges today's price, and limits the Stripe token to it", async () => {
    await go({ now: async () => priceNow(4600) });
    expect(minted).toEqual([4600]);
    expect(charged.map((c) => c.amount_minor)).toEqual([4600]);
    expect(find("run.completed")?.amount.amount_minor).toBe(4600);
    expect(kinds()).toEqual(["evaluation", "redemption", "settlement"]);
    expect(outcome()).toEqual({ status: "paid", rail: "acp", payment_id: "pi_spy" });
  });

  it("tells the shopper today's price beside the link", async () => {
    await go({ mode: "human", now: async () => priceNow(4600) });
    expect(find("treasurer.checkout_handed_off")?.amount.amount_minor).toBe(4600);
    expect(outcome()).toEqual({ status: "handed_off" });
  });

  it.each<[string, string | null, Case]>([
    ["two were asked for", null, { llm: { buys: { quantity: 2 } } }],
    [
      "today's price is over the shopper's budget",
      "session_budget",
      { llm: { budget: 4550 }, now: async () => priceNow(4600) },
    ],
    ["the price jumped", "stale_quote_guard", { now: async () => priceNow(4900) }],
    [
      "the price can't be checked",
      "stale_quote_guard",
      {
        now: async () => {
          throw new Error("the shop is down");
        },
      },
    ],
    ["the shop isn't approved", "merchant_allowlist", { policy: { allowed_merchant_domains: [] } }],
    ["it is another quote", null, { llm: { buys: { ref: "uk:jumper2" } } }],
  ])("stops the run when %s, and names the rule", async (_, rule, c) => {
    const { status, turns } = await go(c);
    expect(status).toBe("blocked");
    expect(find("run.blocked")).toMatchObject({ blocked_by: "guardian", rule });
    expect(find("treasurer.checkout_created")).toBeUndefined();
    expect(charged).toEqual([]);
    // It isn't given another turn to try smaller numbers.
    expect(turns).toBe(1);
  });

  it("won't pay an approved shop that didn't confirm its price, with nobody to ask", async () => {
    await go({ page: async () => [] });
    expect(find("run.blocked")).toMatchObject({
      rule: "stale_quote_guard",
      reason: expect.stringContaining("needs a person's approval"),
    });
  });

  it("lets a person carry on to a shop nobody has approved, having said so", async () => {
    const { status } = await go({ mode: "human", policy: { allowed_merchant_domains: [] } });
    expect(status).toBe("completed");
    expect(find("guardian.evaluated")?.rules).toContainEqual(
      expect.objectContaining({ rule: "merchant_allowlist", verdict: "warn" }),
    );
  });

  it("gives the money back when the card is declined", async () => {
    await go({ pay: async () => ({ ok: false, error: "declined" }) });
    expect(outcome()).toMatchObject({ status: "released" });
  });

  it("treats a payment with no answer as spent, and doesn't try again", async () => {
    const { status } = await go({
      pay: async () => ({ ok: false, error: "connection lost", uncertain: true }),
    });
    expect(status).toBe("blocked");
    expect(find("run.blocked")).toMatchObject({
      blocked_by: "error",
      reason: expect.stringContaining("not known whether"),
    });
    expect(charged).toHaveLength(1);
    expect(kinds()).toEqual(["evaluation", "redemption"]);
  });

  it("remembers earlier runs, so a purchase can't be split between them", async () => {
    const twice = { velocity: { max_checkouts: 2, window_minutes: 60 } };
    const statuses = [];
    for (let i = 0; i < 3; i++) {
      quoteIds.clear();
      trail = [];
      statuses.push((await go({ policy: twice })).status);
    }
    expect(statuses).toEqual(["completed", "completed", "blocked"]);
    expect(find("run.blocked")?.rule).toBe("velocity_limit");
  });
});
