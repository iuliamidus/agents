import { beforeEach, describe, expect, it } from "vitest";
import { createEmitter } from "../agents/emit.js";
import { createApp } from "../app.js";
import { type Db, createInMemoryDb } from "../db.js";
import { events, checkoutSessions } from "../db/schema.js";
import { aListing } from "../sources/__fixtures__/listing.js";
import type { CheckoutSessionWithOrder } from "./types.js";

let db: Db;
let app: ReturnType<typeof createApp>;

beforeEach(async () => {
  db = createInMemoryDb();
  // The shop has no stock list: what it can sell is what a run was quoted.
  const run = createEmitter(db, "r1");
  for (const [quote_id, over] of Object.entries({
    "demo-kettle": { minor: 3499 },
    "demo-mug": { minor: 1200 },
    "demo-teapot": { minor: 2800, availability: "out_of_stock" as const },
    "dollar-mug": { minor: 1200, currency: "USD" },
  })) {
    await run.emit({
      actor: "scout",
      type: "scout.candidate_added",
      payload: { quote: { quote_id, ...aListing(over) } },
    });
  }
  app = createApp({ db });
});

const json = (body: unknown) => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

// Test-only view over any ACP response body (session, session+order, or an error
// with a messages array). Every field we assert on lives on one of those shapes.
type ResponseBody = CheckoutSessionWithOrder & { messages: { code: string }[] };
const readBody = async (res: Response): Promise<ResponseBody> => (await res.json()) as ResponseBody;

async function createSession(items: { id: string; quantity: number }[]) {
  const res = await app.request("/checkout_sessions", json({ items }));
  return { res, body: await readBody(res) };
}

const spt = {
  payment_data: {
    instrument: { type: "card", credential: { type: "spt", token: "spt_test_123" } },
  },
};

// The Guardian looks a price up again before each checkout, and logs what it saw.
describe("a quote whose price has been checked again", () => {
  const checked = (seq: number, minor: number | null, minutesAgo = 0) => {
    const ts = new Date(Date.now() - minutesAgo * 60_000).toISOString();
    const { price, availability, fetched_at } = aListing({ minor: minor ?? 0 });
    db.insert(events)
      .values({
        id: `check_${seq}`,
        runId: "r1",
        seq,
        ts,
        actor: "guardian",
        type: "guardian.requoted",
        payloadJson: JSON.stringify({
          quote_id: "demo-mug",
          original: { price, availability, fetched_at },
          fresh:
            minor === null
              ? { status: "unavailable", reason: "gone" }
              : { status: "fetched", price, availability, fetched_at },
        }),
      })
      .run();
  };
  const total = async () => {
    const { res, body } = await createSession([{ id: "demo-mug", quantity: 1 }]);
    return res.status === 201 ? body.totals.find((t) => t.type === "total")?.amount : res.status;
  };

  it("sells at the latest price", async () => {
    checked(10, 1250, 2);
    checked(11, 1230, 1);
    expect(await total()).toBe(1230);
  });

  it("doesn't fall back to the old price when the check found none", async () => {
    checked(10, null);
    expect(await total()).toBe(422);
  });

  it("doesn't sell at a check that is itself out of date", async () => {
    checked(10, 1250, 31);
    expect(await total()).toBe(422);
  });
});

describe("POST /checkout_sessions", () => {
  it("creates a session ready for payment with correct totals", async () => {
    const { res, body } = await createSession([{ id: "demo-kettle", quantity: 2 }]);
    expect(res.status).toBe(201);
    expect(body.status).toBe("ready_for_payment");
    expect(body.currency).toBe("GBP");
    expect(body.totals.find((t) => t.type === "total")?.amount).toBe(6998);
    expect(res.headers.get("API-Version")).toBeTruthy();
  });

  it("rejects an unknown quote with 422", async () => {
    const { res, body } = await createSession([{ id: "nope", quantity: 1 }]);
    expect(res.status).toBe(422);
    expect(body.messages[0]?.code).toBe("not_found");
  });

  it("accepts an out-of-stock item but is not ready for payment", async () => {
    const { res, body } = await createSession([{ id: "demo-teapot", quantity: 1 }]);
    expect(res.status).toBe(201);
    expect(body.status).toBe("not_ready_for_payment");
    expect(body.messages[0]?.code).toBe("out_of_stock");
  });

  // From the audit: a £12 mug could be relabelled as 12 of any other currency.
  it("won't let the caller change the currency", async () => {
    const items = [{ id: "demo-mug", quantity: 1 }];
    const yen = await app.request("/checkout_sessions", json({ items, currency: "JPY" }));
    expect(yen.status).toBe(422);
    const pounds = await app.request("/checkout_sessions", json({ items, currency: "GBP" }));
    expect(pounds.status).toBe(201);
  });

  it("refuses a basket in two currencies", async () => {
    const { res } = await createSession([
      { id: "demo-mug", quantity: 1 },
      { id: "dollar-mug", quantity: 1 },
    ]);
    expect(res.status).toBe(422);
  });

  it("won't sell at an old price", async () => {
    db.update(events).set({ ts: "2026-01-01T00:00:00.000Z" }).run();
    expect((await createSession([{ id: "demo-mug", quantity: 1 }])).res.status).toBe(422);
  });

  it("rejects a malformed body with 400", async () => {
    const res = await app.request("/checkout_sessions", json({ items: [] }));
    expect(res.status).toBe(400);
  });
});

describe("GET /checkout_sessions/:id", () => {
  it("retrieves an existing session", async () => {
    const { body: created } = await createSession([{ id: "demo-mug", quantity: 1 }]);
    const res = await app.request(`/checkout_sessions/${created.id}`);
    expect(res.status).toBe(200);
    expect((await readBody(res)).id).toBe(created.id);
  });

  it("404s an unknown session", async () => {
    expect((await app.request("/checkout_sessions/cs_missing")).status).toBe(404);
  });
});

describe("POST /checkout_sessions/:id/complete", () => {
  it("completes payment and returns an order", async () => {
    const { body: created } = await createSession([{ id: "demo-kettle", quantity: 1 }]);
    const res = await app.request(`/checkout_sessions/${created.id}/complete`, json(spt));
    const body = await readBody(res);
    expect(res.status).toBe(200);
    expect(body.status).toBe("completed");
    expect(body.order.checkout_session_id).toBe(created.id);
    expect(body.order.status).toBe("confirmed");
  });

  it("declines an invalid payment token with 402", async () => {
    const { body: created } = await createSession([{ id: "demo-kettle", quantity: 1 }]);
    const bad = {
      payment_data: { instrument: { type: "card", credential: { type: "spt", token: "bogus" } } },
    };
    const res = await app.request(`/checkout_sessions/${created.id}/complete`, json(bad));
    expect(res.status).toBe(402);
    expect((await readBody(res)).messages[0]?.code).toBe("payment_declined");
  });

  it("conflicts (409) when completing an already-completed session", async () => {
    const { body: created } = await createSession([{ id: "demo-kettle", quantity: 1 }]);
    await app.request(`/checkout_sessions/${created.id}/complete`, json(spt));
    const res = await app.request(`/checkout_sessions/${created.id}/complete`, json(spt));
    expect(res.status).toBe(409);
  });

  it("won't take payment for an expired session", async () => {
    const { body: created } = await createSession([{ id: "demo-mug", quantity: 1 }]);
    const past = "2026-01-01T00:00:00.000Z";
    const sessionJson = JSON.stringify({ ...created, expires_at: past });
    db.update(checkoutSessions).set({ sessionJson, expiresAt: past }).run();
    const res = await app.request(`/checkout_sessions/${created.id}/complete`, json(spt));
    expect(res.status).toBe(409);
    expect((await readBody(res)).messages[0]?.code).toBe("session_expired");
  });

  it("422s when the session is not ready for payment", async () => {
    const { body: created } = await createSession([{ id: "demo-teapot", quantity: 1 }]);
    const res = await app.request(`/checkout_sessions/${created.id}/complete`, json(spt));
    expect(res.status).toBe(422);
  });
});

describe("POST /checkout_sessions/:id/cancel", () => {
  it("cancels an open session", async () => {
    const { body: created } = await createSession([{ id: "demo-mug", quantity: 1 }]);
    const res = await app.request(`/checkout_sessions/${created.id}/cancel`, json({}));
    expect(res.status).toBe(200);
    expect((await readBody(res)).status).toBe("canceled");
  });

  it("405s when canceling a completed session", async () => {
    const { body: created } = await createSession([{ id: "demo-mug", quantity: 1 }]);
    await app.request(`/checkout_sessions/${created.id}/complete`, json(spt));
    const res = await app.request(`/checkout_sessions/${created.id}/cancel`, json({}));
    expect(res.status).toBe(405);
  });
});
