import type {
  FreshPrice,
  Money,
  Policy,
  Quote,
  RuleResult,
  RunMode,
  StoreCheckResult,
} from "@openhouse/schema";

/** Everything the rules may look at. They fetch nothing and remember nothing. */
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

/** Always seven results, in the order of `GuardianRule`. */
export function evaluateRules(_input: RuleInput): RuleResult[] {
  throw new Error("not implemented");
}
