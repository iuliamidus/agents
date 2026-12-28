// The seven rules. Each one is a function from the facts to a verdict and a
// sentence saying why. They fetch nothing and remember nothing, which is what
// lets every case be a row in a table (rules.test.ts).

import {
  type FreshPrice,
  GuardianRule,
  type Money,
  type Policy,
  type Quote,
  type RuleResult,
  type RuleVerdict,
  type RunMode,
  type StoreCheckResult,
} from "@openhouse/schema";
import { findTerm } from "./text.js";

/** Everything the rules may look at. */
export interface RuleInput {
  policy: Policy;
  mode: RunMode;
  /** What the shopper said they would spend, if they did. */
  brief_budget: Money | null;
  /** The quote the Analyst decided on, as Scout first saw it. */
  chosen: Quote;
  quantity: number;
  fresh: FreshPrice;
  store_check: StoreCheckResult;
  /** Already spent or set aside by this run. */
  spent_minor: number;
  /** Checkouts already allowed inside the velocity window, across all runs. */
  recent_checkouts: number;
}

type Finding = [verdict: RuleVerdict, detail: string];
type Rule = { version: string; check: (input: RuleInput) => Finding };

/**
 * What would be spent: today's price times the quantity. Without a price for
 * today it falls back to the quoted one, so the record can still say how much was
 * asked for; `stale_quote_guard` has already failed by then.
 */
export function amountOf({
  chosen,
  fresh,
  quantity,
}: Pick<RuleInput, "chosen" | "fresh" | "quantity">): Money {
  const price = fresh.status === "fetched" ? fresh.price : chosen.price;
  return { amount_minor: price.amount_minor * quantity, currency: price.currency };
}

const show = (minor: number, currency: string) => `${(minor / 100).toFixed(2)} ${currency}`;

// Limits are in the policy's currency, and nothing here converts. An amount in any
// other currency can't be compared, and what can't be compared doesn't pass.
function withAmount(input: RuleInput, check: (minor: number, shown: string) => Finding): Finding {
  const { amount_minor, currency } = amountOf(input);
  if (currency !== input.policy.currency) {
    return ["fail", `the price is in ${currency} and the policy is in ${input.policy.currency}`];
  }
  if (amount_minor < 0) return ["fail", `${show(amount_minor, currency)} is not a real price`];
  return check(amount_minor, show(amount_minor, currency));
}

// Exact, apart from capitals and a leading `www.`. Anything outside plain ASCII is
// never a match: lower-casing alone turns some look-alike letters into real ones.
function isListed(domain: string, allowed: string[]): boolean {
  if (!/^[\x21-\x7e]+$/.test(domain)) return false;
  const bare = (d: string) => d.toLowerCase().replace(/^www\./, "");
  return allowed.some((listed) => bare(listed) === bare(domain));
}

const RULES: Record<GuardianRule, Rule> = {
  per_transaction_cap: {
    version: "1",
    check: (input) =>
      withAmount(input, (minor, shown) => {
        const cap = input.policy.per_transaction_cap;
        const limit = show(cap, input.policy.currency);
        return minor <= cap
          ? ["pass", `${shown} is within the ${limit} limit for one purchase`]
          : ["fail", `${shown} is over the ${limit} limit for one purchase`];
      }),
  },

  session_budget: {
    version: "1",
    check: (input) =>
      withAmount(input, (minor, shown) => {
        const { policy, brief_budget: brief, spent_minor: spent } = input;
        if (brief && brief.currency !== policy.currency) {
          return ["fail", `the shopper's budget is in ${brief.currency}, not ${policy.currency}`];
        }
        const own = brief !== null && brief.amount_minor < policy.session_budget;
        const budget = own ? brief.amount_minor : policy.session_budget;
        const against = `the ${own ? "shopper's" : "run's"} ${show(budget, policy.currency)} budget`;
        const already = spent > 0 ? ` on top of ${show(spent, policy.currency)} already spent` : "";
        return spent + minor <= budget
          ? ["pass", `${shown}${already} is within ${against}`]
          : ["fail", `${shown}${already} is over ${against}`];
      }),
  },

  velocity_limit: {
    version: "1",
    check: ({ policy, recent_checkouts: recent }) => {
      const { max_checkouts: max, window_minutes: minutes } = policy.velocity;
      const detail = `${recent} checkout(s) in the last ${minutes} minutes, limit ${max}`;
      return [recent < max ? "pass" : "fail", detail];
    },
  },

  merchant_allowlist: {
    version: "1",
    check: ({ policy, mode, chosen }) => {
      const domain = chosen.merchant_domain;
      if (domain !== null && isListed(domain, policy.allowed_merchant_domains)) {
        return ["pass", `${domain} is on the list of approved shops`];
      }
      return [
        policy.unverified_shop[mode],
        `${domain ?? "a shop with no known domain"} is not on the list of approved shops`,
      ];
    },
  },

  category_rules: {
    version: "1",
    check: ({ policy, chosen }) => {
      const { category, title, description } = chosen;
      const blocked = category === null ? undefined : findTerm(category, policy.blocked_categories);
      if (blocked) return ["fail", `the category "${category}" is blocked (${blocked})`];

      const term =
        findTerm(title, policy.blocked_terms) ?? findTerm(description, policy.blocked_terms);
      if (term) return ["fail", `the listing mentions "${term}", which is blocked`];

      return category === null
        ? ["pass", "no category was given; no blocked words in the title or description"]
        : ["pass", `category "${category}" is allowed; no blocked words in the listing`];
    },
  },

  approval_threshold: {
    version: "1",
    check: (input) =>
      withAmount(input, (minor, shown) => {
        const { notify_above: notify, approval_above: ask, currency } = input.policy;
        if (minor > ask) return ["needs_approval", `${shown} is over ${show(ask, currency)}`];
        if (minor > notify) return ["warn", `${shown} is over ${show(notify, currency)}`];
        return ["pass", `${shown} is small enough to go ahead unannounced`];
      }),
  },

  stale_quote_guard: {
    version: "1",
    check: ({ policy, mode, chosen, fresh, store_check }) => {
      if (fresh.status === "unavailable") {
        return ["fail", `the price could not be checked again: ${fresh.reason}`];
      }
      if (fresh.availability === "out_of_stock") return ["fail", "it is now out of stock"];

      const was = chosen.price;
      const now = fresh.price;
      const change = `${show(was.amount_minor, was.currency)} when found, ${show(now.amount_minor, now.currency)} now`;
      if (was.currency !== now.currency) return ["fail", `the currency changed: ${change}`];

      // Compared as whole numbers, so exactly 5% is exactly 5%.
      const moved = Math.abs(now.amount_minor - was.amount_minor) * 100;
      const percent = policy.max_price_move_percent;
      if (moved > percent * was.amount_minor) {
        return ["fail", `the price moved more than ${percent}%: ${change}`];
      }

      switch (store_check) {
        case "match":
          return ["pass", change];
        case "unknown":
          return [
            policy.unverified_shop[mode],
            `${change}, but the shop's own page did not confirm it`,
          ];
        // The shopper is shown the difference beside the link. A sandbox run has
        // nobody to show it to.
        case "price_differs":
        case "currency_differs":
          return [
            mode === "human" ? "warn" : "fail",
            `${change}, but the shop's own page shows a different ${store_check === "price_differs" ? "price" : "currency"}`,
          ];
      }
    },
  },
};

/** Always seven results, in the order of `GuardianRule`. */
export function evaluateRules(input: RuleInput): RuleResult[] {
  return GuardianRule.options.map((rule) => {
    const { version, check } = RULES[rule];
    const [verdict, detail] = check(input);
    return { rule, version, verdict, detail };
  });
}
