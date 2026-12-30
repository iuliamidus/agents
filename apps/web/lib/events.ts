import type { Event } from "@openhouse/schema";

// How events read in English. Shared by the plain log and the dollhouse, so the
// two can't describe the same event differently.

export function money(m: { amount_minor: number; currency: string }): string {
  const symbol = m.currency === "GBP" ? "£" : m.currency === "USD" ? "$" : `${m.currency} `;
  return `${symbol}${(m.amount_minor / 100).toFixed(2)}`;
}

// One line per event. Exhaustive over the union, so adding an event type to the
// schema surfaces here as a type error rather than a silently blank row.
export function summarize(event: Event): string {
  switch (event.type) {
    case "run.created":
      return `“${event.payload.brief_text}” · ${event.payload.region.toUpperCase()} · ${event.payload.currency} · ${event.payload.mode}`;
    case "brief.parsed": {
      const i = event.payload.intent;
      return `item: ${i.item}${i.budget ? ` · budget ${money(i.budget)}` : " · no budget stated"}`;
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
    case "run.completed":
      return event.payload.outcome === "purchased"
        ? `sandbox purchase: ${event.payload.quantity} for ${money(event.payload.amount)}`
        : `handed to you to pay: ${event.payload.quantity} for ${money(event.payload.amount)}, before shipping`;
    case "run.blocked":
      return event.payload.reason;
  }
}
