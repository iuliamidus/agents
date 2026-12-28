import { z } from "zod";

// The limits a Guardian enforces. All amounts are minor units of the one
// `currency`: a policy never converts, for the reasons given at `Region`.
//
// Every object is strict and nothing has a default. A misspelt or forgotten limit
// must be an error when the policy loads, because the alternative is discovering
// that it was never enforced.

const Limit = z.number().int().nonnegative();
// Matching ignores punctuation, so a term without a letter or number would never match.
const Term = z.string().regex(/[\p{L}\p{N}]/u, "needs a letter or a number");

// What to do about something nobody has vouched for: a shop that isn't listed, or
// a price the shop's own page wouldn't confirm.
const Unverified = z.enum(["warn", "needs_approval"]);

export const Policy = z
  .object({
    version: z.string().min(1),
    currency: z.string().length(3),
    per_transaction_cap: Limit,
    // For one run. The shopper's own budget applies instead when it is lower.
    session_budget: Limit,
    // Across all runs, which is what catches a purchase split between them.
    velocity: z
      .object({ max_checkouts: Limit, window_minutes: z.number().int().positive() })
      .strict(),
    allowed_merchant_domains: z.array(z.string().regex(/^[a-z0-9.-]+$/, "a lower-case domain")),
    blocked_categories: z.array(Term),
    // Looked for in the title and description, since most sources give no category.
    blocked_terms: z.array(Term),
    notify_above: Limit,
    approval_above: Limit,
    max_price_move_percent: z.number().min(0).max(100),
    // Per ending. In a `human` run the shopper sees the shop and pays there
    // themselves; in a `sandbox` run nobody is looking.
    unverified_shop: z.object({ human: Unverified, sandbox: Unverified }).strict(),
  })
  .strict()
  .refine((p) => p.notify_above <= p.approval_above, {
    message: "notify_above must not be higher than approval_above",
    path: ["notify_above"],
  });
export type Policy = z.infer<typeof Policy>;
