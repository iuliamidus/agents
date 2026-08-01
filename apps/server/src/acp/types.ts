import { z } from "zod";

// ACP wire types — our documented SUBSET of the Agentic Commerce Protocol
// checkout spec (https://www.agenticcommerce.dev/docs/reference/checkout).
// These describe the external protocol surface, so they live here in the server,
// not in @openhouse/schema (which holds OUR domain types). Every field we drop
// versus the full spec is recorded in docs/decisions.md.

// The date-based protocol version we implement against, echoed in responses and
// expected in the `API-Version` request header.
export const API_VERSION = "2026-01-30";

// Status subset. Full spec has 11 states; we model the happy path plus the two
// terminals and one "can't pay yet" state (e.g. out of stock).
export const SessionStatus = z.enum([
  "not_ready_for_payment",
  "ready_for_payment",
  "completed",
  "canceled",
]);
export type SessionStatus = z.infer<typeof SessionStatus>;

// ── Requests (validated on the way in) ───────────────────────────────────────

export const Buyer = z
  .object({
    first_name: z.string().optional(),
    last_name: z.string().optional(),
    email: z.string().email().optional(),
  })
  .strict();

const RequestItem = z
  .object({
    id: z.string(),
    quantity: z.number().int().positive(),
  })
  .strict();

export const CreateCheckoutSessionRequest = z
  .object({
    items: z.array(RequestItem).min(1),
    // Spec marks currency required; we default it from the catalog product when
    // omitted (deviation, logged). Kept optional here so agents can rely on that.
    currency: z.string().length(3).optional(),
    buyer: Buyer.optional(),
  })
  .strict();
export type CreateCheckoutSessionRequest = z.infer<typeof CreateCheckoutSessionRequest>;

// The SPT credential the agent hands us. `credential.type` is "spt" per spec.
export const PaymentData = z.object({
  instrument: z.object({
    type: z.string(),
    credential: z.object({
      type: z.literal("spt"),
      token: z.string(),
    }),
  }),
  billing_address: z
    .object({
      name: z.string(),
      line_one: z.string(),
      line_two: z.string().optional(),
      city: z.string(),
      state: z.string(),
      country: z.string().length(2),
      postal_code: z.string(),
    })
    .optional(),
});
export type PaymentData = z.infer<typeof PaymentData>;

export const CompleteCheckoutSessionRequest = z
  .object({
    payment_data: PaymentData,
    buyer: Buyer.optional(),
  })
  .strict();
export type CompleteCheckoutSessionRequest = z.infer<typeof CompleteCheckoutSessionRequest>;

export const CancelCheckoutSessionRequest = z
  .object({
    intent_trace: z
      .object({
        reason_code: z.string().optional(),
        trace_summary: z.string().optional(),
      })
      .optional(),
  })
  .strict()
  .optional();

// ── Response shapes (constructed by the service) ─────────────────────────────

export interface Total {
  type: "subtotal" | "total";
  display_text: string;
  amount: number; // minor units
}

export interface LineItem {
  id: string;
  item: { id: string; name: string; unit_amount: number };
  quantity: number;
  name: string;
  description: string;
  totals: Total[];
}

export interface Link {
  type: string;
  url: string;
}

export type Message =
  | { type: "error"; code: string; content_type: "plain"; content: string }
  | { type: "info"; content_type: "plain"; content: string };

export interface CheckoutSession {
  id: string;
  protocol: { version: string };
  status: SessionStatus;
  currency: string;
  line_items: LineItem[];
  totals: Total[];
  messages: Message[];
  links: Link[];
  created_at: string;
  updated_at: string;
  expires_at: string;
}

export interface Order {
  id: string;
  checkout_session_id: string;
  permalink_url: string;
  status: "confirmed";
}

export interface CheckoutSessionWithOrder extends CheckoutSession {
  order: Order;
}
