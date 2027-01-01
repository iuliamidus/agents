import type { Event, GuardianRule, RuleVerdict } from "@openhouse/schema";
import { validateEvent } from "@openhouse/schema";
import { describe, expect, it } from "vitest";
import { Director } from "./director";
import { DOLLS, FLOORS, Stage } from "./stage";

const TS = "2026-12-29T10:00:00.000Z";
const gbp = (amount_minor: number) => ({ amount_minor, currency: "GBP" });

type Draft = {
  [T in Event["type"]]: Pick<Extract<Event, { type: T }>, "type" | "actor" | "payload">;
}[Event["type"]];

// Invented shops and prices, checked against the schema so a scene can't be
// tested with an event the server could never send.
function script(...drafts: Draft[]): Event[] {
  return drafts.map((d, seq) => {
    const result = validateEvent({ ...d, run_id: "run_test", seq, ts: TS });
    if (!result.ok) throw new Error(`bad fixture: ${JSON.stringify(result.error)}`);
    return result.event;
  });
}

const quote = (i: number) => ({
  quote_id: `q${i}`,
  source: "shopify_catalog" as const,
  product_ref: `p${i}`,
  variant_ref: null,
  title: `Teapot number ${i}`,
  description: "",
  category: null,
  merchant: `Shop ${i}`,
  merchant_domain: "example.com",
  price: gbp(2000 + i * 100),
  availability: "in_stock" as const,
  product_url: null,
  checkout_url: null,
  image_url: null,
  ships_from_home: null,
  condition: null,
  fetched_at: TS,
});
const action = {
  kind: "checkout" as const,
  quote_id: "q1",
  quantity: 1,
  merchant: "Shop 1",
  amount: gbp(2100),
  rail: null,
  quote: { quoted_amount: gbp(2100), quoted_at: TS },
};
const RULES: GuardianRule[] = [
  "per_transaction_cap",
  "session_budget",
  "velocity_limit",
  "merchant_allowlist",
  "category_rules",
  "approval_threshold",
  "stale_quote_guard",
];

const opening = (finds: number): Draft[] => [
  {
    type: "run.created",
    actor: "system",
    payload: {
      brief_text: "a teapot under £30",
      region: "uk",
      currency: "GBP",
      mode: "human",
      shopper: null,
      exercise: null,
    },
  },
  {
    type: "brief.parsed",
    actor: "system",
    payload: {
      intent: {
        item: "teapot",
        constraints: [],
        budget: gbp(3000),
        preferences: [],
        condition: null,
      },
    },
  },
  {
    type: "scout.source_queried",
    actor: "scout",
    payload: {
      source_id: "shopify",
      source_type: "shopify_catalog",
      query: "teapot",
      result_count: finds,
      error: null,
    },
  },
  ...Array.from(
    { length: finds },
    (_, i): Draft => ({
      type: "scout.candidate_added",
      actor: "scout",
      payload: { quote: quote(i) },
    }),
  ),
];
const choice: Draft[] = [
  {
    type: "analyst.shortlisted",
    actor: "analyst",
    payload: { criteria: [{ name: "price", weight: 1 }], shortlisted: [] },
  },
  {
    type: "analyst.decided",
    actor: "analyst",
    payload: {
      chosen: {
        quote_id: "q1",
        title: "Teapot number 1",
        price: gbp(2100),
        merchant: "Shop 1",
        url: null,
        score: 80,
      },
      rationale: "It pours.",
      caveat: null,
      criteria: [],
      alternatives_rejected: [],
    },
  },
  {
    type: "treasurer.store_checked",
    actor: "treasurer",
    payload: {
      quote_id: "q1",
      url: null,
      quoted: gbp(2100),
      store_price: null,
      result: "unknown",
      detail: "no page",
      variant: null,
    },
  },
];
const evaluated = (verdict: "allow" | "deny" | "needs_approval", shop: RuleVerdict): Draft => ({
  type: "guardian.evaluated",
  actor: "guardian",
  payload: {
    action,
    policy_version: "1",
    rules: RULES.map((rule) => ({
      rule,
      version: "1",
      verdict: rule === "merchant_allowlist" ? shop : "pass",
      detail: "",
    })),
    verdict,
    approval_id: null,
  },
});
const asked = (approval_id: string): Draft => ({
  type: "approval.requested",
  actor: "concierge",
  payload: {
    approval_id,
    reason: "the shop is not on the list",
    action,
    triggered_by: "merchant_allowlist",
    channel: "dashboard",
    expires_at: null,
  },
});
const blocked = (
  blocked_by: "guardian" | "no_suitable_candidate" | "error" | "approval_timeout",
): Draft => ({
  type: "run.blocked",
  actor: "system",
  payload: { reason: "because", blocked_by, rule: null },
});
const completed = (outcome: "purchased" | "handed_off"): Draft => ({
  type: "run.completed",
  actor: "system",
  payload: { outcome, quote_id: "q1", quantity: 1, amount: gbp(2100) },
});

const RUNS = {
  "handed over": script(
    ...opening(5),
    ...choice,
    evaluated("allow", "warn"),
    {
      type: "treasurer.checkout_handed_off",
      actor: "treasurer",
      payload: {
        quote_id: "q1",
        quantity: 1,
        merchant: "Shop 1",
        amount: gbp(2100),
        url: "https://example.com/cart",
        url_kind: "checkout",
      },
    },
    completed("handed_off"),
  ),
  bought: script(
    ...opening(11), // more finds than planes
    ...choice,
    evaluated("allow", "pass"),
    {
      type: "treasurer.checkout_created",
      actor: "treasurer",
      payload: {
        checkout_session_id: "cs",
        quote_id: "q1",
        quantity: 1,
        merchant: "Shop 1",
        amount: gbp(2100),
        rail: "acp",
      },
    },
    {
      type: "treasurer.payment_authorized",
      actor: "treasurer",
      payload: {
        checkout_session_id: "cs",
        payment_id: "pi",
        order_id: "o",
        amount: gbp(2100),
        rail: "acp",
      },
    },
    completed("purchased"),
  ),
  "stopped by the Guardian": script(
    ...opening(3),
    ...choice,
    evaluated("needs_approval", "needs_approval"),
    blocked("guardian"),
  ),
  "asked about, refreshed, then approved": script(
    ...opening(3),
    ...choice,
    evaluated("needs_approval", "needs_approval"),
    asked("a1"),
    evaluated("needs_approval", "needs_approval"),
    asked("a2"),
    {
      type: "approval.granted",
      actor: "human",
      payload: { approval_id: "a2", approver: "x", channel: "dashboard", note: null },
    },
    evaluated("allow", "needs_approval"),
    completed("purchased"),
  ),
  "never answered": script(
    ...opening(3),
    ...choice,
    evaluated("needs_approval", "needs_approval"),
    asked("a1"),
    blocked("approval_timeout"),
  ),
  "nothing found": script(...opening(0), blocked("no_suitable_candidate")),
  "failed mid-search": script(...opening(2), blocked("error")),
};

function play(events: readonly Event[]) {
  const stage = new Stage();
  const director = new Director(stage);
  director.script = events;
  return { stage, director };
}

function untilDone({ director, stage }: ReturnType<typeof play>, each = () => {}) {
  for (let i = 0; i < 40_000 && !director.done; i++) {
    each();
    director.tick(1 / 60);
  }
  expect(director.done).toBe(true);
  for (let i = 0; i < 2000; i++) director.tick(1 / 60); // the walks home
  return stage;
}

function expectTidy(stage: Stage) {
  for (const name of DOLLS) {
    const d = stage.dolls[name];
    expect(d.y).toBe(FLOORS[d.floor]);
    expect(d.held || d.falling || d.riding).toBe(false);
  }
  expect(stage.lift.busy).toBe(false);
  expect(stage.view.say).toBeNull();
}

describe.each(Object.entries(RUNS))("a run that is %s", (_, events) => {
  it("plays to the end and files every event", () => {
    const show = play(events);
    expectTidy(untilDone(show));
    expect(show.director.filed).toBe(events.length);
  });

  it("looks the same whether watched or skipped to the end", () => {
    const watched = untilDone(play(events));
    const skipped = play(events);
    skipped.director.seek(events.length);
    expect(skipped.stage.view).toEqual(watched.view);
    const carried = (s: Stage) => Object.values(s.props).map((p) => [p.on, p.by]);
    expect(carried(skipped.stage)).toEqual(carried(watched));
  });

  it("survives dolls being picked up and dropped anywhere", () => {
    for (let seed = 1; seed <= 25; seed++) {
      let r = seed * 7919;
      const random = () => {
        r = (r * 16807) % 2147483647;
        return r / 2147483647;
      };
      const show = play(events);
      let held: (typeof DOLLS)[number] | null = null;
      const stage = untilDone(show, () => {
        if (held && random() < 0.05) {
          show.stage.drop(held);
          held = null;
        } else if (held) {
          show.stage.carry(held, 200 + random() * 1000, 150 + random() * 700);
        } else if (random() < 0.006) {
          held = DOLLS[Math.floor(random() * DOLLS.length)]!;
        }
      });
      if (held) stage.drop(held);
      for (let i = 0; i < 2000; i++) show.director.tick(1 / 60);
      expectTidy(stage);
    }
  });
});

it("waits for a live run's next event, then carries on", () => {
  const events = RUNS["stopped by the Guardian"];
  const show = play(events.slice(0, 2));
  for (let i = 0; i < 5000; i++) show.director.tick(1 / 60);
  expect(show.director.played).toBe(2);
  expect(show.director.done).toBe(false);
  show.director.script = events;
  untilDone(show);
});

it("keeps the phone ringing until there is an answer", () => {
  const all = RUNS["never answered"];
  const { stage, director } = play(all.slice(0, -1));
  director.seek(all.length - 1);
  for (let i = 0; i < 6000; i++) director.tick(1 / 60);
  expect(stage.ringing).toBe(true);
  director.script = all;
  untilDone({ stage, director });
  expect(stage.ringing).toBe(false);
});

it("can go back to an earlier moment", () => {
  const events = RUNS.bought;
  const show = play(events);
  show.director.seek(events.length);
  show.director.seek(2);
  expect(show.director.played).toBe(2);
  expect(show.stage.view.pins).toEqual([]);
  expect(show.stage.props.parcel.on).toBe(false);
});

it("shows each rule's own verdict on the light board", () => {
  const show = play(RUNS["handed over"]);
  show.director.seek(RUNS["handed over"].length);
  expect(show.stage.view.lights).toEqual(["pass", "pass", "pass", "warn", "pass", "pass", "pass"]);
});

it("hurries when a live run gets ahead, but never past reading speed", () => {
  const { director } = play([]);
  const [event] = RUNS.bought;
  const paceWith = (waiting: number) => {
    director.script = Array(waiting).fill(event);
    return director.pace;
  };
  expect([0, 1].map(paceWith)).toEqual([1, 1]);
  expect(paceWith(3)).toBeGreaterThan(1);
  expect(paceWith(3)).toBeLessThan(paceWith(4));
  expect(paceWith(500)).toBe(2.4);
});
