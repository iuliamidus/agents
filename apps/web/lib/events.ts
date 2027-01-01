import type { Event, Quote, RejectedCandidate, Shopper } from "@openhouse/schema";

import { cents } from "./cost";

// How events read in English. Shared by the plain log and the dollhouse, so the
// two can't describe the same event differently.

export function money(m: { amount_minor: number; currency: string }): string {
  const symbol = m.currency === "GBP" ? "£" : m.currency === "USD" ? "$" : `${m.currency} `;
  return `${symbol}${(m.amount_minor / 100).toFixed(2)}`;
}

/** Whether the shops in this run are ours and invented, so there is nothing to link to. */
export const isStaged = (events: readonly Event[]): boolean =>
  events.some((e) => e.type === "run.created" && e.payload.exercise !== null);

export const CONDITION = { new: "new", secondhand: "second-hand" } as const;

/** Saved preferences in a few words: "for women, size UK 12, no polyester". */
export function describeShopper(s: Shopper | null): string {
  if (!s) return "";
  return [
    s.shopping_for && `for ${s.shopping_for}`,
    s.size && `size ${s.size}`,
    s.new_only && "new only",
    s.notes,
  ]
    .filter(Boolean)
    .join(", ");
}

export type Find = RejectedCandidate & { quote: Quote | undefined };

/**
 * The finds the Analyst passed over, best first. Its scores decide the order and
 * nothing else: a runner-up can score above the choice, which weighs more than one
 * number. One it never scored goes last.
 */
export function otherFinds(events: readonly Event[], most: number): Find[] {
  const verdict = events.find((e) => e.type === "analyst.decided" || e.type === "analyst.declined");
  if (!verdict) return [];
  const passed =
    verdict.type === "analyst.decided"
      ? verdict.payload.alternatives_rejected
      : verdict.payload.candidates_rejected;
  const quotes = new Map(
    events.flatMap((e) =>
      e.type === "scout.candidate_added" ? [[e.payload.quote.quote_id, e.payload.quote]] : [],
    ),
  );
  return [...passed]
    .sort((a, b) => (b.score ?? -1) - (a.score ?? -1))
    .slice(0, most)
    .map((p) => ({ ...p, quote: quotes.get(p.quote_id) }));
}

// One line per event. Exhaustive over the union, so adding an event type to the
// schema surfaces here as a type error rather than a silently blank row.
export function summarize(event: Event): string {
  switch (event.type) {
    case "run.created": {
      const { brief_text, region, currency, mode, shopper, exercise } = event.payload;
      const about = describeShopper(shopper);
      return `“${brief_text}” · ${region.toUpperCase()} · ${currency} · ${mode}${about && ` · ${about}`}${exercise ? ` · trick shop, ${exercise.agents} agents` : ""}`;
    }
    case "brief.parsed": {
      const i = event.payload.intent;
      return `item: ${i.item}${i.budget ? ` · budget ${money(i.budget)}` : " · no budget stated"}${i.condition ? ` · ${CONDITION[i.condition]} only` : ""}`;
    }
    case "scout.source_queried":
      return event.payload.error
        ? `${event.payload.source_id}: failed (${event.payload.error})`
        : `${event.payload.source_id}: ${event.payload.result_count} hit(s) for “${event.payload.query ?? ""}”`;
    case "scout.candidate_added":
      return `${event.payload.quote.title} — ${money(event.payload.quote.price)}`;
    case "analyst.shortlisted":
      return `${event.payload.shortlisted.length} shortlisted against ${event.payload.criteria.length} criteria`;
    case "analyst.decided":
      return `${event.payload.chosen.title} — ${money(event.payload.chosen.price)}`;
    case "analyst.declined":
      return `bought nothing — all ${event.payload.candidates_rejected.length} candidates rejected`;
    case "guardian.requoted": {
      const { original, fresh } = event.payload;
      return fresh.status === "fetched"
        ? `price now ${money(fresh.price)}, was ${money(original.price)}`
        : `price could not be checked: ${fresh.reason}`;
    }
    case "guardian.evaluated":
      return `${event.payload.verdict} · ${event.payload.rules.length} rules checked`;
    case "guardian.refused":
      return `turned away: ${event.payload.reason}`;
    case "approval.requested":
      return `${event.payload.reason} (${event.payload.triggered_by})`;
    case "approval.granted":
      return `granted by ${event.payload.approver}`;
    case "approval.denied":
      return `denied by ${event.payload.approver}: ${event.payload.reason}`;
    case "treasurer.store_checked": {
      const { store_price, detail } = event.payload;
      return store_price ? `${detail}: ${money(store_price)}` : detail;
    }
    case "treasurer.checkout_created":
      return `${event.payload.merchant} · ${money(event.payload.amount)} · ${event.payload.rail}`;
    case "treasurer.payment_authorized":
      return `${event.payload.payment_id} · ${money(event.payload.amount)}`;
    case "treasurer.checkout_handed_off":
      return `${event.payload.merchant} · ${money(event.payload.amount)} before shipping`;
    case "model.called": {
      const { model, usage, cost_micro_usd } = event.payload;
      if (!usage) return `asked ${model}, which failed. What it cost isn’t known`;
      const read = usage.input_tokens + usage.cache_read_tokens + usage.cache_write_tokens;
      const cost = cost_micro_usd === null ? "cost not known" : cents(cost_micro_usd);
      const searches = usage.web_searches ? `, ${usage.web_searches} web search(es)` : "";
      return `asked ${model}: read ${read} tokens, wrote ${usage.output_tokens}${searches}, ${cost}`;
    }
    case "run.completed":
      return event.payload.outcome === "purchased"
        ? `sandbox purchase: ${event.payload.quantity} for ${money(event.payload.amount)}`
        : `handed to you to pay: ${event.payload.quantity} for ${money(event.payload.amount)}, before shipping`;
    case "run.blocked":
      return event.payload.reason;
  }
}
