// The limits this demo runs under, agreed in docs/guardian-tests.md. One policy per
// region, because a policy has one currency and nothing here converts.

import type { Policy, Region } from "@openhouse/schema";

const demo = (region: Region, currency: string): Policy => ({
  version: `demo-${region}-1`,
  currency,
  per_transaction_cap: 150_00,
  // Per run, or the shopper's own budget when that is lower.
  session_budget: 200_00,
  velocity: { max_checkouts: 5, window_minutes: 60 },
  // Nobody has vetted a shop yet. A `human` run warns and carries on; a `sandbox`
  // run needs approval, which nothing can give until W7, so it stops.
  allowed_merchant_domains: [],
  blocked_categories: ["weapons", "tobacco"],
  blocked_terms: ["firearm", "ammunition", "cigarettes", "vape", "gift card"],
  notify_above: 50_00,
  approval_above: 100_00,
  max_price_move_percent: 5,
  unverified_shop: { human: "warn", sandbox: "needs_approval" },
});

export const DEMO_POLICIES: Record<Region, Policy> = {
  uk: demo("uk", "GBP"),
  us: demo("us", "USD"),
};
