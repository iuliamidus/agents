"use client";

import type { Event } from "@openhouse/schema";
import Link from "next/link";
import { use } from "react";
import { useRunStream } from "../useRunStream";

// The plain renderer: a run as a list of events, live.
//
// Deliberately bare. This is the reference view that proves the stream works and
// carries everything a reader needs; W5's console and W6's house are richer
// renderings of *this same stream*, and neither may require data this page
// lacks.

const ACTOR_STYLES: Record<string, string> = {
  system: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  scout: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300",
  analyst: "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300",
  guardian: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300",
  treasurer: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  concierge: "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300",
  human: "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300",
};

function money(m: { amount_minor: number; currency: string }): string {
  const symbol = m.currency === "GBP" ? "£" : m.currency === "USD" ? "$" : `${m.currency} `;
  return `${symbol}${(m.amount_minor / 100).toFixed(2)}`;
}

// One line per event. Exhaustive over the union, so adding an event type to the
// schema surfaces here as a type error rather than a silently blank row.
function summarize(event: Event): string {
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

// The Analyst's output is a product surface, not a log line: the reasoning and
// the rejections are the whole reason this system is auditable, so they render
// in full rather than being truncated into the row above. Shared by both
// outcomes — a decision (one chosen, alternatives rejected) and a decline (all
// rejected).
function DecisionCard({
  event,
}: { event: Extract<Event, { type: "analyst.decided" | "analyst.declined" }> }) {
  const p =
    event.type === "analyst.decided"
      ? {
          rationale: event.payload.rationale,
          criteria: event.payload.criteria,
          rejected: event.payload.alternatives_rejected,
          label: "alternatives rejected",
        }
      : {
          rationale: event.payload.reason,
          criteria: event.payload.criteria,
          rejected: event.payload.candidates_rejected,
          label: "candidates rejected",
        };
  return (
    <div className="mt-2 space-y-3 rounded-md border border-violet-200 bg-violet-50/50 p-4 text-sm dark:border-violet-900 dark:bg-violet-950/30">
      <p className="whitespace-pre-wrap leading-relaxed">{p.rationale}</p>

      {p.criteria.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {p.criteria.map((c) => (
            <span
              key={c.name}
              className="rounded bg-white/70 px-1.5 py-0.5 text-xs text-zinc-600 dark:bg-black/30 dark:text-zinc-400"
            >
              {c.name} · {c.weight}
            </span>
          ))}
        </div>
      )}

      {p.rejected.length > 0 && (
        <details>
          <summary className="cursor-pointer text-xs font-medium text-zinc-600 dark:text-zinc-400">
            {p.rejected.length} {p.label}
          </summary>
          <ul className="mt-2 space-y-1.5">
            {p.rejected.map((a) => (
              <li key={a.quote_id} className="text-xs text-zinc-600 dark:text-zinc-400">
                <span className="font-medium text-zinc-800 dark:text-zinc-200">{a.title}</span>{" "}
                <span className="tabular-nums">({money(a.price)})</span> — {a.reason}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

// Where a `human` run ends: the shop's link, and anything to know before using it.
function HandoffCard({
  handoff,
  check,
}: {
  handoff: Extract<Event, { type: "treasurer.checkout_handed_off" }>["payload"];
  check: Extract<Event, { type: "treasurer.store_checked" }>["payload"] | undefined;
}) {
  const warning = !check
    ? "The price was not checked against the shop's own page."
    : check.result === "match"
      ? null
      : `Check the price before you pay. We were quoted ${money(check.quoted)}, but ${check.detail}${
          check.store_price ? ` (${money(check.store_price)})` : ""
        }.`;
  return (
    <div className="mt-2 space-y-3 rounded-md border border-emerald-200 bg-emerald-50/50 p-4 text-sm dark:border-emerald-900 dark:bg-emerald-950/30">
      {warning && (
        <p className="rounded bg-amber-100 px-3 py-2 text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          {warning}
        </p>
      )}
      <p>
        Nothing has been bought. {money(handoff.amount)} is the item price; {handoff.merchant} adds
        shipping and any tax at its checkout.
      </p>
      <a
        href={handoff.url}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-block font-medium underline underline-offset-4"
      >
        {handoff.url_kind === "checkout" ? "Open checkout at" : "Open the product page at"}{" "}
        {new URL(handoff.url).hostname}
      </a>
    </div>
  );
}

export default function RunPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { events, connected } = useRunStream(id);

  const storeCheck = events.find((e) => e.type === "treasurer.store_checked")?.payload;
  const terminal = events.find((e) => e.type === "run.completed" || e.type === "run.blocked");

  return (
    <main className="mx-auto max-w-3xl px-6 py-12">
      <Link href="/runs" className="text-sm text-zinc-500 underline underline-offset-4">
        ← all runs
      </Link>

      <header className="mt-4 flex items-baseline justify-between gap-4">
        <h1 className="font-mono text-sm text-zinc-500">{id}</h1>
        <span className="text-xs text-zinc-500">
          {terminal
            ? terminal.type === "run.completed"
              ? "completed"
              : "blocked"
            : connected
              ? "running…"
              : "disconnected"}
        </span>
      </header>

      {events.length === 0 && (
        <p className="mt-8 text-sm text-zinc-500">Waiting for the first event…</p>
      )}

      <ol className="mt-6 space-y-1">
        {events.map((event) => (
          <li
            key={event.seq}
            className="rounded px-2 py-1.5 hover:bg-zinc-50 dark:hover:bg-zinc-900"
          >
            <div className="flex items-baseline gap-3">
              <span className="w-6 shrink-0 text-right font-mono text-xs tabular-nums text-zinc-400">
                {event.seq}
              </span>
              <span
                className={`shrink-0 rounded px-1.5 py-0.5 text-xs ${ACTOR_STYLES[event.actor] ?? ""}`}
              >
                {event.actor}
              </span>
              <span className="shrink-0 font-mono text-xs text-zinc-500">{event.type}</span>
              <span className="min-w-0 flex-1 text-sm text-zinc-700 dark:text-zinc-300">
                {summarize(event)}
              </span>
            </div>
            {(event.type === "analyst.decided" || event.type === "analyst.declined") && (
              <DecisionCard event={event} />
            )}
            {event.type === "treasurer.checkout_handed_off" && (
              <HandoffCard handoff={event.payload} check={storeCheck} />
            )}
          </li>
        ))}
      </ol>
    </main>
  );
}
