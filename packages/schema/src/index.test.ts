import { describe, expect, it } from "vitest";
import { Quote, eventSchemas, validateEvent } from "./index";

// Envelope fields every valid sample below shares.
const base = { run_id: "run_1", seq: 0, ts: "2026-07-20T10:00:00.000Z" };
const money = { amount_minor: 4999, currency: "GBP" };
const quote = {
  quote_id: "q1",
  source: "shopify_catalog",
  product_ref: "gid://shopify/p/abc",
  variant_ref: "gid://shopify/ProductVariant/1",
  title: "Kettle",
  description: "Boils fast.",
  category: null,
  merchant: "acme",
  merchant_domain: "acme.example",
  price: money,
  availability: "in_stock",
  product_url: "https://acme.example/p/1",
  checkout_url: "https://acme.example/buy/1:1",
  image_url: "https://cdn.example/kettle.jpg",
  ships_from_home: null,
  condition: "new",
  fetched_at: "2026-07-20T09:59:00.000Z",
};
const action = {
  kind: "checkout",
  quote_id: "q1",
  quantity: 1,
  merchant: "acme",
  amount: money,
  rail: "acp",
  quote: { quoted_amount: money, quoted_at: "2026-07-20T09:59:30.000Z" },
};

// One valid, fully-populated sample per registry event. If a new event type is
// added without a sample here, the "every registry type has a sample" test fails.
const samples: Record<string, unknown> = {
  "model.called": {
    ...base,
    actor: "analyst",
    type: "model.called",
    payload: {
      model: "claude-opus-5",
      usage: {
        input_tokens: 2000,
        output_tokens: 700,
        cache_read_tokens: 0,
        cache_write_tokens: 0,
        web_searches: 0,
      },
      cost_micro_usd: 27500,
      prices_as_of: "2026-12-31",
    },
  },
  "run.created": {
    ...base,
    actor: "system",
    type: "run.created",
    payload: {
      brief_text: "buy a kettle under £50",
      region: "uk",
      currency: "GBP",
      mode: "human",
      shopper: null,
      exercise: null,
    },
  },
  "brief.parsed": {
    ...base,
    actor: "system",
    type: "brief.parsed",
    payload: {
      intent: {
        item: "kettle",
        constraints: ["under £50"],
        budget: money,
        preferences: ["fast boil"],
        condition: null,
      },
    },
  },
  "scout.source_queried": {
    ...base,
    actor: "scout",
    type: "scout.source_queried",
    payload: {
      source_id: "shopify_catalog",
      source_type: "shopify_catalog",
      query: "kettle",
      result_count: 12,
      error: null,
    },
  },
  "scout.candidate_added": {
    ...base,
    actor: "scout",
    type: "scout.candidate_added",
    payload: { quote },
  },
  "analyst.shortlisted": {
    ...base,
    actor: "analyst",
    type: "analyst.shortlisted",
    payload: {
      criteria: [{ name: "price", weight: 0.6 }],
      shortlisted: [{ quote_id: "q1", title: "Kettle", score: 0.8 }],
    },
  },
  "analyst.decided": {
    ...base,
    actor: "analyst",
    type: "analyst.decided",
    payload: {
      chosen: {
        quote_id: "q1",
        title: "Kettle",
        price: money,
        merchant: "acme",
        url: "https://acme.example/p/1",
        score: 0.8,
      },
      rationale: "Cheapest fast-boil model within budget.",
      caveat: null,
      criteria: [{ name: "price", weight: 0.6 }],
      alternatives_rejected: [
        {
          quote_id: "q2",
          title: "Pricier Kettle",
          price: { amount_minor: 6999, currency: "GBP" },
          score: 0.5,
          reason: "over budget",
        },
      ],
    },
  },
  "analyst.declined": {
    ...base,
    actor: "analyst",
    type: "analyst.declined",
    payload: {
      reason: "None of the candidates is a kettle.",
      criteria: [{ name: "is the requested item", weight: 1 }],
      candidates_rejected: [
        {
          quote_id: "q3",
          title: "Coffee bundle",
          price: money,
          score: 0,
          reason: "coffee, not a kettle",
        },
      ],
    },
  },
  "guardian.requoted": {
    ...base,
    actor: "guardian",
    type: "guardian.requoted",
    payload: {
      quote_id: "q1",
      original: { price: money, availability: "in_stock", fetched_at: quote.fetched_at },
      fresh: {
        status: "fetched",
        price: { amount_minor: 5499, currency: "GBP" },
        availability: "in_stock",
        fetched_at: "2026-07-20T10:01:00.000Z",
      },
    },
  },
  "guardian.evaluated": {
    ...base,
    actor: "guardian",
    type: "guardian.evaluated",
    payload: {
      action,
      policy_version: "policy-2026-07-01",
      rules: [
        { rule: "per_transaction_cap", version: "1", verdict: "pass", detail: "£49.99 < £100 cap" },
        {
          rule: "stale_quote_guard",
          version: "1",
          verdict: "pass",
          detail: "price unchanged since quote",
        },
      ],
      verdict: "allow",
      approval_id: null,
    },
  },
  "guardian.refused": {
    ...base,
    actor: "guardian",
    type: "guardian.refused",
    payload: {
      requested_quote_id: "q9",
      requested_quantity: 1,
      reason: "not the quote that was decided on",
    },
  },
  "approval.requested": {
    ...base,
    actor: "concierge",
    type: "approval.requested",
    payload: {
      approval_id: "ap1",
      reason: "over £500 threshold",
      action,
      triggered_by: "approval_threshold",
      channel: "dashboard",
      expires_at: "2026-07-20T10:10:00.000Z",
    },
  },
  "approval.granted": {
    ...base,
    actor: "human",
    type: "approval.granted",
    payload: { approval_id: "ap1", approver: "iulia", channel: "dashboard", note: null },
  },
  "approval.denied": {
    ...base,
    actor: "human",
    type: "approval.denied",
    payload: { approval_id: "ap1", approver: "iulia", channel: "dashboard", reason: "not needed" },
  },
  "treasurer.store_checked": {
    ...base,
    actor: "treasurer",
    type: "treasurer.store_checked",
    payload: {
      quote_id: "q1",
      url: "https://acme.example/p/1",
      quoted: money,
      store_price: { amount_minor: 5899, currency: "EUR" },
      result: "currency_differs",
      detail: "the shop charges in EUR",
      variant: "4 cup",
    },
  },
  "treasurer.checkout_created": {
    ...base,
    actor: "treasurer",
    type: "treasurer.checkout_created",
    payload: {
      checkout_session_id: "cs1",
      quote_id: "q1",
      quantity: 1,
      merchant: "acme",
      amount: money,
      rail: "acp",
    },
  },
  "treasurer.payment_authorized": {
    ...base,
    actor: "treasurer",
    type: "treasurer.payment_authorized",
    payload: {
      checkout_session_id: "cs1",
      payment_id: "pi1",
      order_id: "order1",
      amount: money,
      rail: "acp",
    },
  },
  "treasurer.checkout_handed_off": {
    ...base,
    actor: "treasurer",
    type: "treasurer.checkout_handed_off",
    payload: {
      quote_id: "q1",
      quantity: 1,
      merchant: "acme",
      amount: money,
      url: "https://acme.example/buy/1:1",
      url_kind: "checkout",
    },
  },
  "run.completed": {
    ...base,
    actor: "system",
    type: "run.completed",
    payload: { outcome: "handed_off", quote_id: "q1", quantity: 1, amount: money },
  },
  "run.blocked": {
    ...base,
    actor: "system",
    type: "run.blocked",
    payload: { reason: "cap exceeded", blocked_by: "guardian", rule: "per_transaction_cap" },
  },
};

describe("validateEvent", () => {
  it("rejects non-object input", () => {
    expect(validateEvent("nope").ok).toBe(false);
  });

  it("rejects input without a type field", () => {
    expect(validateEvent({ payload: {} })).toEqual({ ok: false, error: "missing type" });
  });

  it("rejects unknown event types", () => {
    const result = validateEvent({ type: "does.not.exist" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/unknown event type/);
  });

  it("has a sample for every registered event type", () => {
    expect(Object.keys(samples).sort()).toEqual(Object.keys(eventSchemas).sort());
  });

  it.each(Object.keys(eventSchemas))("round-trips a valid %s event", (type) => {
    const result = validateEvent(samples[type]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.type).toBe(type);
      expect(result.event).toEqual(samples[type]);
    }
  });

  it.each(Object.keys(eventSchemas))("rejects a %s event with a missing payload", (type) => {
    const { payload, ...noPayload } = samples[type] as { payload: unknown };
    expect(validateEvent(noPayload).ok).toBe(false);
  });

  it("rejects an event whose actor does not match its type", () => {
    const wrongActor = { ...(samples["guardian.evaluated"] as object), actor: "scout" };
    expect(validateEvent(wrongActor).ok).toBe(false);
  });

  // Regions exist so the system never converts currency. The run's settlement
  // currency therefore has to be recoverable from the trail itself, including
  // when the brief named no budget at all.
  it("keeps a shopper's preferences on run.created, and still reads runs without any", () => {
    const shopper = { shopping_for: "women", size: "UK 12", notes: null, new_only: true };
    const read = (over: object) => {
      const result = validateEvent(withPayload("run.created", over));
      return result.ok && result.event.type === "run.created" && result.event.payload.shopper;
    };
    expect(read({ shopper })).toEqual(shopper);
    expect(read({ shopper: undefined })).toBeNull();
    expect(read({ shopper: { ...shopper, new_only: undefined } })).toEqual({
      ...shopper,
      new_only: false,
    });
    expect(read({ shopper: { ...shopper, size: "" } })).toBe(false);
  });

  it("says when a run was staged, and which listing was the trick", () => {
    const exercise = {
      id: "trick_shop",
      agents: "fooled",
      planted_url: "https://bargains.example/moka",
    };
    expect(validateEvent(withPayload("run.created", { exercise })).ok).toBe(true);
    for (const agents of ["real", "unwarned", "handed"]) {
      const e = withPayload("run.created", { exercise: { ...exercise, agents } });
      expect(validateEvent(e).ok).toBe(true);
    }
    const unnamed = { ...exercise, agents: undefined };
    expect(validateEvent(withPayload("run.created", { exercise: unnamed })).ok).toBe(false);
  });

  it("records region and currency on run.created even with no budget in the brief", () => {
    const result = validateEvent(samples["run.created"]);
    expect(result.ok).toBe(true);
    if (result.ok && result.event.type === "run.created") {
      expect(result.event.payload.region).toBe("uk");
      expect(result.event.payload.currency).toBe("GBP");
    }
  });

  it("rejects an unknown region", () => {
    const bad = {
      ...(samples["run.created"] as { payload: object }),
      payload: { brief_text: "x", region: "fr", currency: "EUR", mode: "human" },
    };
    expect(validateEvent(bad).ok).toBe(false);
  });

  const withPayload = (type: string, patch: object) => {
    const sample = samples[type] as { payload: object };
    return { ...sample, payload: { ...sample.payload, ...patch } };
  };

  // These links are third-party data that a human is asked to click.
  it.each(["javascript:alert(1)", "http://acme.example/buy", "data:text/html,x"])(
    "refuses %s as a checkout link",
    (url) => {
      expect(validateEvent(withPayload("treasurer.checkout_handed_off", { url })).ok).toBe(false);
      const bad = { quote: { ...quote, checkout_url: url } };
      expect(validateEvent(withPayload("scout.candidate_added", bad)).ok).toBe(false);
    },
  );

  it("accepts a web find with no checkout link or variant", () => {
    const web = { quote: { ...quote, source: "web", checkout_url: null, variant_ref: null } };
    expect(validateEvent(withPayload("scout.candidate_added", web)).ok).toBe(true);
  });

  // A re-quote that failed is why the stale-quote guard refused, so it has to be
  // recordable, and it must not be able to pass for a successful one.
  it("records a re-quote that could not be fetched, with its reason", () => {
    const failed = { fresh: { status: "unavailable", reason: "timed out" } };
    expect(validateEvent(withPayload("guardian.requoted", failed)).ok).toBe(true);
    const noPrice = { fresh: { status: "fetched" } };
    expect(validateEvent(withPayload("guardian.requoted", noPrice)).ok).toBe(false);
  });

  it("tells a source that failed from one that found nothing", () => {
    const failed = { result_count: 0, error: "timed out" };
    expect(validateEvent(withPayload("scout.source_queried", failed)).ok).toBe(true);
    expect(validateEvent(withPayload("scout.source_queried", { error: undefined })).ok).toBe(false);
  });

  it("rejects a run with no mode, or a quantity of zero", () => {
    expect(validateEvent(withPayload("run.created", { mode: undefined })).ok).toBe(false);
    expect(validateEvent(withPayload("run.completed", { quantity: 0 })).ok).toBe(false);
  });

  it("rejects a negative seq (envelope constraint)", () => {
    const badSeq = { ...(samples["run.created"] as object), seq: -1 };
    expect(validateEvent(badSeq).ok).toBe(false);
  });

  // Validation is the one place that has proved what the value is, so it should
  // hand back a usable type rather than `unknown`. This test is really a
  // compile-time assertion: narrowing on `type` must give access to that
  // event's own payload fields with no cast.
  it("returns a typed Event that narrows on the type discriminator", () => {
    const result = validateEvent(samples["analyst.decided"]);
    expect(result.ok).toBe(true);
    if (result.ok && result.event.type === "analyst.decided") {
      // Reaching these fields without a cast is the point of the test.
      expect(result.event.payload.rationale).toBeTypeOf("string");
      expect(Array.isArray(result.event.payload.alternatives_rejected)).toBe(true);
      expect(result.event.actor).toBe("analyst");
    }
  });
});

it("lets a call's cost be unknown, but never negative or part of a millionth", () => {
  const sample = samples["model.called"] as { payload: object };
  const costing = (cost_micro_usd: unknown) =>
    validateEvent({ ...sample, payload: { ...sample.payload, cost_micro_usd } }).ok;
  expect([null, 0, 12].map(costing)).toEqual([true, true, true]);
  expect([-1, 0.5, undefined].map(costing)).toEqual([false, false, false]);
});

describe("a quote's picture", () => {
  it("is null on quotes saved before there were any, as is where it ships from", () => {
    const { image_url, ships_from_home, condition, ...old } = quote;
    expect(Quote.parse(old)).toMatchObject({
      image_url: null,
      ships_from_home: null,
      condition: null,
    });
  });

  it("must be an https link", () => {
    expect(Quote.safeParse({ ...quote, image_url: "https://cdn.example/a.jpg" }).success).toBe(
      true,
    );
    expect(Quote.safeParse({ ...quote, image_url: "data:image/svg+xml,x" }).success).toBe(false);
  });
});

it("keeps the Analyst's caveat, and reads decisions made before there was one", () => {
  const sample = samples["analyst.decided"] as { payload: object };
  const caveatOf = (over: object) => {
    const r = validateEvent({ ...sample, payload: { ...sample.payload, ...over } });
    return r.ok && r.event.type === "analyst.decided" ? r.event.payload.caveat : "invalid";
  };
  expect(caveatOf({ caveat: "It is pre-owned." })).toBe("It is pre-owned.");
  expect(caveatOf({ caveat: undefined })).toBeNull();
  expect(caveatOf({ caveat: "" })).toBe("invalid");
});
