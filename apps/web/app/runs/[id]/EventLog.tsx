import { money, summarize } from "@/lib/events";
import { STEP_NAMES, costly, duration, runSteps } from "@/lib/steps";
import type { Event } from "@openhouse/schema";
import { DownloadRecord, RunCost } from "./Steps";
import { TrickCard } from "./TrickCard";

// The plain renderer: a run as a list of events.
//
// Deliberately bare. This is the reference view that proves the stream carries
// everything a reader needs. The dollhouse is a richer drawing of *this same
// stream*, and may not require data this list lacks.

const ACTOR_STYLES: Record<string, string> = {
  system: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  scout: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300",
  analyst: "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300",
  guardian: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300",
  treasurer: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  concierge: "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300",
  human: "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300",
};

// The Analyst's output is a product surface, not a log line: the reasoning and
// the rejections are the whole reason this system is auditable, so they render
// in full rather than being truncated into the row above. Shared by both
// outcomes — a decision (one chosen, alternatives rejected) and a decline (all
// rejected).
export function DecisionCard({
  event,
}: { event: Extract<Event, { type: "analyst.decided" | "analyst.declined" }> }) {
  const p =
    event.type === "analyst.decided"
      ? {
          rationale: event.payload.rationale,
          caveat: event.payload.caveat,
          criteria: event.payload.criteria,
          rejected: event.payload.alternatives_rejected,
          label: "alternatives rejected",
        }
      : {
          rationale: event.payload.reason,
          caveat: null,
          criteria: event.payload.criteria,
          rejected: event.payload.candidates_rejected,
          label: "candidates rejected",
        };
  return (
    <div className="mt-2 space-y-3 rounded-md border border-violet-200 bg-violet-50/50 p-4 text-sm dark:border-violet-900 dark:bg-violet-950/30">
      <p className="whitespace-pre-wrap leading-relaxed">{p.rationale}</p>
      {p.caveat && (
        <p>
          <b>Worth knowing:</b> {p.caveat}
        </p>
      )}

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
export function HandoffCard({
  handoff,
  check,
}: {
  handoff: Extract<Event, { type: "treasurer.checkout_handed_off" }>["payload"];
  check: Extract<Event, { type: "treasurer.store_checked" }>["payload"] | undefined;
}) {
  const warning = !check
    ? "The price was not checked with the shop itself."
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

export function EventLog({ events }: { events: Event[] }) {
  const storeCheck = events.find((e) => e.type === "treasurer.store_checked")?.payload;
  return (
    <>
      {events.length === 0 && (
        <p className="mt-8 text-sm text-zinc-500">Waiting for the first event…</p>
      )}
      {["run.completed", "run.blocked"].includes(events.at(-1)?.type ?? "") && (
        <TrickCard events={events} />
      )}
      {events.length > 0 && (
        <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
          {runSteps(events).map((s) => (
            <div key={s.id}>
              <dt className="font-semibold">{STEP_NAMES[s.id].title}</dt>
              <dd className="text-zinc-500">
                {s.result}
                {s.ms !== null && `, ${duration(s.ms)}`}
                {s.cost && s.cost.calls > 0 && `, ${costly(s.cost)}`}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <div className="mt-4 text-sm [&>p]:text-zinc-500">
        <RunCost events={events} />
      </div>
      <DownloadRecord events={events} />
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
    </>
  );
}
