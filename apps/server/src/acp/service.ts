import {
  type Availability,
  type Event,
  FreshPrice,
  type Money,
  type Quote,
  Quote as QuoteSchema,
} from "@openhouse/schema";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../db.js";
import { events, checkoutSessions } from "../db/schema.js";
import type { PaymentHandler } from "../payments/handler.js";
import {
  API_VERSION,
  type CheckoutSession,
  type CheckoutSessionWithOrder,
  type CompleteCheckoutSessionRequest,
  type CreateCheckoutSessionRequest,
  type LineItem,
  type Message,
  type Order,
  type SessionStatus,
  type Total,
} from "./types.js";

// A service call maps directly onto an HTTP response: a status code and a JSON
// body. Errors carry a `messages` array exactly like a real ACP session would,
// so the failure shape is consistent with the success shape.
export type ServiceResult =
  | { status: number; body: CheckoutSession | CheckoutSessionWithOrder }
  | { status: number; body: { messages: Message[] } };

// A completed payment also reports the processor's own reference. It sits beside
// the body because ACP's wire format has no field for it, yet without it an order
// cannot be matched to the charge that paid for it.
export type PaidResult = { status: 200; body: CheckoutSessionWithOrder; payment_id: string };

const SESSION_TTL_MS = 30 * 60 * 1000; // 30 minutes

function errorBody(code: string, content: string): { messages: Message[] } {
  return { messages: [{ type: "error", code, content_type: "plain", content }] };
}

function formatMoney(amount: number, currency: string): string {
  return `${(amount / 100).toFixed(2)} ${currency}`;
}

// Something with a known price that can go in a session. Where the price came from
// is settled before this point.
export interface SessionItem {
  id: string;
  title: string;
  description: string;
  price: Money;
  availability: Availability;
  quantity: number;
}

function buildLineItems(items: SessionItem[]): { lineItems: LineItem[]; subtotal: number } {
  let subtotal = 0;
  const lineItems = items.map((item) => {
    const { quantity } = item;
    const lineTotal = item.price.amount_minor * quantity;
    subtotal += lineTotal;
    return {
      id: `li_${item.id}`,
      item: { id: item.id, name: item.title, unit_amount: item.price.amount_minor },
      quantity,
      name: item.title,
      description: item.description,
      totals: [
        {
          type: "total",
          display_text: `Line total (${formatMoney(lineTotal, item.price.currency)})`,
          amount: lineTotal,
        } satisfies Total,
      ],
    } satisfies LineItem;
  });
  return { lineItems, subtotal };
}

function persist(db: Db, session: CheckoutSession, order: Order | null): void {
  db.insert(checkoutSessions)
    .values({
      id: session.id,
      status: session.status,
      currency: session.currency,
      sessionJson: JSON.stringify(order ? { ...session, order } : session),
      orderJson: order ? JSON.stringify(order) : null,
      createdAt: session.created_at,
      updatedAt: session.updated_at,
      expiresAt: session.expires_at,
    })
    .onConflictDoUpdate({
      target: checkoutSessions.id,
      set: {
        status: session.status,
        sessionJson: JSON.stringify(order ? { ...session, order } : session),
        orderJson: order ? JSON.stringify(order) : null,
        updatedAt: session.updated_at,
      },
    })
    .run();
}

function load(db: Db, id: string): { session: CheckoutSession; order: Order | null } | null {
  const row = db
    .select()
    .from(checkoutSessions)
    .where(inArray(checkoutSessions.id, [id]))
    .get();
  if (!row) return null;
  const session = JSON.parse(row.sessionJson) as CheckoutSession;
  const order = row.orderJson ? (JSON.parse(row.orderJson) as Order) : null;
  return { session, order };
}

// How long after it was recorded a quote can still be checked out.
const QUOTE_TTL_MS = 30 * 60 * 1000;

// The merchant keeps no catalogue. An item id is a `quote_id`, and its price is the
// latest one the event log has for it: Scout's, or the Guardian's own check since.
// One record, which agents and the checkout both read and neither can change.
function findQuote(db: Db, quoteId: string): Quote | null {
  const latest = (type: Event["type"], field: string) =>
    db
      .select()
      .from(events)
      .where(
        and(eq(events.type, type), sql`json_extract(${events.payloadJson}, ${field}) = ${quoteId}`),
      )
      .orderBy(desc(events.ts), desc(events.seq))
      .get();

  const found = latest("scout.candidate_added", "$.quote.quote_id");
  if (!found) return null;
  const parsed = QuoteSchema.safeParse(JSON.parse(found.payloadJson).quote);
  if (!parsed.success) return null;

  const checked = latest("guardian.requoted", "$.quote_id");
  if (!checked) return isRecent(found.ts) ? parsed.data : null;
  // Checked again and no price came back: the old one is no longer good.
  const fresh = FreshPrice.safeParse(JSON.parse(checked.payloadJson).fresh);
  if (!fresh.success || fresh.data.status !== "fetched" || !isRecent(checked.ts)) return null;
  return { ...parsed.data, price: fresh.data.price, availability: fresh.data.availability };
}

const isRecent = (ts: string) => Date.now() - Date.parse(ts) <= QUOTE_TTL_MS;

export function createCheckoutSession(db: Db, req: CreateCheckoutSessionRequest): ServiceResult {
  const quantities = new Map<string, number>();
  for (const item of req.items) {
    quantities.set(item.id, (quantities.get(item.id) ?? 0) + item.quantity);
  }

  const items: SessionItem[] = [];
  const missing: string[] = [];
  for (const [id, quantity] of quantities) {
    const quote = findQuote(db, id);
    if (quote) items.push({ ...quote, id, quantity });
    else missing.push(id);
  }
  if (missing.length > 0) {
    return {
      status: 422,
      body: errorBody("not_found", `unknown or out-of-date quote(s): ${missing.join(", ")}`),
    };
  }

  // One currency per session, and it is the quotes'. A caller may state it, but
  // not change it: 42.00 GBP must never become 42.00 of something else.
  const currencies = new Set(items.map((i) => i.price.currency));
  if (req.currency) currencies.add(req.currency.toUpperCase());
  const [currency, other] = currencies;
  if (!currency || other) {
    return { status: 422, body: errorBody("unsupported", "the currencies don't match") };
  }
  return openSession(db, items, currency);
}

// Open a session for items whose prices are already settled, all in one currency.
export function openSession(db: Db, items: SessionItem[], currency: string): ServiceResult {
  const { lineItems, subtotal } = buildLineItems(items);
  const totals: Total[] = [
    {
      type: "subtotal",
      display_text: `Subtotal (${formatMoney(subtotal, currency)})`,
      amount: subtotal,
    },
    { type: "total", display_text: `Total (${formatMoney(subtotal, currency)})`, amount: subtotal },
  ];

  // If anything is out of stock we accept the session but can't take payment yet.
  const outOfStock = items.some((i) => i.availability === "out_of_stock");
  const status: SessionStatus = outOfStock ? "not_ready_for_payment" : "ready_for_payment";
  const messages: Message[] = outOfStock
    ? [
        {
          type: "error",
          code: "out_of_stock",
          content_type: "plain",
          content: "one or more items are out of stock",
        },
      ]
    : [];

  const now = new Date();
  const session: CheckoutSession = {
    id: `cs_${crypto.randomUUID()}`,
    protocol: { version: API_VERSION },
    status,
    currency,
    line_items: lineItems,
    totals,
    messages,
    links: [],
    created_at: now.toISOString(),
    updated_at: now.toISOString(),
    expires_at: new Date(now.getTime() + SESSION_TTL_MS).toISOString(),
  };
  persist(db, session, null);
  return { status: 201, body: session };
}

export function getCheckoutSession(db: Db, id: string): ServiceResult {
  const loaded = load(db, id);
  if (!loaded) return { status: 404, body: errorBody("not_found", `no session ${id}`) };
  const { session, order } = loaded;
  return { status: 200, body: order ? { ...session, order } : session };
}

export async function completeCheckoutSession(
  db: Db,
  id: string,
  req: CompleteCheckoutSessionRequest,
  payments: PaymentHandler,
): Promise<ServiceResult | PaidResult> {
  const loaded = load(db, id);
  if (!loaded) return { status: 404, body: errorBody("not_found", `no session ${id}`) };
  const { session } = loaded;

  if (session.status === "completed" || session.status === "canceled") {
    return { status: 409, body: errorBody("conflict", `session is ${session.status}`) };
  }
  // The price was only promised until then.
  if (Date.parse(session.expires_at) <= Date.now()) {
    return { status: 409, body: errorBody("session_expired", "session has expired") };
  }
  if (session.status !== "ready_for_payment") {
    return {
      status: 422,
      body: errorBody("intervention_required", "session is not ready for payment"),
    };
  }

  const amount = session.totals.find((t) => t.type === "total")?.amount ?? 0;
  const result = await payments.charge({
    amount_minor: amount,
    currency: session.currency,
    token: req.payment_data.instrument.credential.token,
    session_id: session.id,
  });
  if (!result.ok) {
    // The caller must be able to tell "declined" from "we never heard back".
    if (result.uncertain) {
      return { status: 502, body: errorBody("payment_unconfirmed", result.error) };
    }
    return { status: 402, body: errorBody("payment_declined", result.error) };
  }

  const completed: CheckoutSession = {
    ...session,
    status: "completed",
    updated_at: new Date().toISOString(),
  };
  const order: Order = {
    id: `order_${crypto.randomUUID()}`,
    checkout_session_id: session.id,
    permalink_url: `https://openhouse.local/orders/${session.id}`,
    status: "confirmed",
  };
  persist(db, completed, order);
  return { status: 200, body: { ...completed, order }, payment_id: result.payment_id };
}

export function cancelCheckoutSession(db: Db, id: string): ServiceResult {
  const loaded = load(db, id);
  if (!loaded) return { status: 404, body: errorBody("not_found", `no session ${id}`) };
  const { session } = loaded;
  if (session.status === "completed") {
    return { status: 405, body: errorBody("conflict", "completed session cannot be canceled") };
  }
  const canceled: CheckoutSession = {
    ...session,
    status: "canceled",
    updated_at: new Date().toISOString(),
  };
  persist(db, canceled, null);
  return { status: 200, body: canceled };
}
