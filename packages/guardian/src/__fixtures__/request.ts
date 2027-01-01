// One valid purchase. Each test changes the single thing it is about.

import type { Approval, FreshPrice, Policy, Quote } from "@openhouse/schema";
import {
  type CheckoutRequest,
  type GuardianDeps,
  type GuardianEvent,
  createGuardian,
} from "../guardian.js";
import { type AuditStore, createMemoryStore } from "../store.js";

export const NOW = new Date("2027-01-04T12:00:00.000Z");
export const later = (ms: number) => new Date(NOW.getTime() + ms);
export const MINUTE = 60_000;

export const gbp = (amount_minor: number) => ({ amount_minor, currency: "GBP" });

export const aPolicy = (over: Partial<Policy> = {}): Policy => ({
  version: "test-1",
  currency: "GBP",
  per_transaction_cap: 15000,
  session_budget: 20000,
  velocity: { max_checkouts: 5, window_minutes: 60 },
  allowed_merchant_domains: ["shop.example"],
  blocked_categories: ["Weapons"],
  blocked_terms: ["knife", "gift card"],
  notify_above: 5000,
  approval_above: 10000,
  max_price_move_percent: 5,
  unverified_shop: { human: "warn", sandbox: "needs_approval" },
  ...over,
});

export const aQuote = (minor = 4000, over: Partial<Quote> = {}): Quote => ({
  quote_id: "q1",
  source: "shopify_catalog",
  product_ref: "p1",
  variant_ref: "v1",
  title: "Moka pot, 3 cup",
  description: "Aluminium stovetop coffee maker.",
  category: null,
  merchant: "The Shop",
  merchant_domain: "shop.example",
  price: gbp(minor),
  availability: "in_stock",
  product_url: "https://shop.example/moka",
  checkout_url: "https://shop.example/cart/1:1",
  image_url: null,
  ships_from_home: null,
  condition: null,
  fetched_at: "2027-01-04T11:59:00.000Z",
  ...over,
});

export const freshAt = (
  minor: number,
  over: Partial<Extract<FreshPrice, { status: "fetched" }>> = {},
): FreshPrice => ({
  status: "fetched",
  price: gbp(minor),
  availability: "in_stock",
  fetched_at: NOW.toISOString(),
  ...over,
});

export const aRequest = (over: Partial<CheckoutRequest> = {}): CheckoutRequest => ({
  run_id: "r1",
  mode: "sandbox",
  rail: "acp",
  requested: { quote_id: "q1", quantity: 1 },
  agreed_quantity: 1,
  brief: { text: "a moka pot", budget: null },
  chosen: aQuote(),
  rationale: "Right size, well under budget.",
  alternatives_rejected: [],
  store_check: "match",
  approval: null,
  ...over,
});

export const anApproval = (over: Partial<Approval> = {}): Approval => ({
  approval_id: "ap1",
  approver: "test person",
  channel: "dashboard",
  quote_id: "q1",
  quantity: 1,
  max_amount: gbp(12000),
  granted_at: NOW.toISOString(),
  expires_at: later(10 * MINUTE).toISOString(),
  ...over,
});

/** A Guardian with a clock and a price the test can move. */
export function setup(over: Partial<GuardianDeps> = {}) {
  const world = {
    now: NOW,
    // By default the price hasn't moved.
    requote: async (quote: Quote): Promise<FreshPrice> => freshAt(quote.price.amount_minor),
  };
  const events: GuardianEvent[] = [];
  const store: AuditStore = over.store ?? createMemoryStore();
  const guardian = createGuardian({
    policy: aPolicy(),
    requote: (quote) => world.requote(quote),
    emit: async (event) => {
      events.push(event);
    },
    now: () => world.now,
    requote_timeout_ms: 20,
    ...over,
    store,
  });
  return { guardian, world, events, store };
}
