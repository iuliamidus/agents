import { summarize } from "@/lib/events";
import { STEP_NAMES, type Step, type StepId, costly, duration, runCost } from "@/lib/steps";
import type { Event } from "@openhouse/schema";
import styles from "./steps.module.css";

/** The run in six steps, always in view. Pick one to see what is behind it. */
export function StepStrip({
  steps,
  open,
  onOpen,
}: { steps: Step[]; open: StepId | null; onOpen: (id: StepId) => void }) {
  return (
    <ol className={styles.strip} aria-label="Every step of this run">
      {steps.map(({ id, state, result, ms, cost }) => (
        <li key={id}>
          <button
            type="button"
            data-state={state}
            aria-current={state === "now" ? "step" : undefined}
            aria-expanded={open === id}
            disabled={state === "waiting" || state === "skipped"}
            onClick={() => onOpen(id)}
          >
            <b>{STEP_NAMES[id].title}</b>
            <span>{result}</span>
            {ms !== null && (
              <small>
                {duration(ms)}
                {cost && cost.calls > 0 && `, ${costly(cost)}`}
              </small>
            )}
          </button>
        </li>
      ))}
    </ol>
  );
}

/** How long a step took, once it is over, and what the AI in it cost. */
export function Took({ step: { ms, cost } }: { step: Step }) {
  if (ms === null) return null;
  return (
    <p className={styles.took}>
      Took {duration(ms)}.{" "}
      {cost &&
        (cost.calls === 0
          ? "No AI was used here, only our own code."
          : `${times(cost.calls)}: ${costly(cost)}.`)}
    </p>
  );
}

const times = (n: number) => (n === 1 ? "Asked Claude once" : `Asked Claude ${n} times`);

/** What the whole run cost in AI. Nothing for a run with no costs on its record. */
export function RunCost({ events }: { events: readonly Event[] }) {
  const cost = runCost(events);
  const priced = events.find((e) => e.type === "model.called")?.payload.prices_as_of;
  if (!cost || !priced) return null;
  const date = new Date(priced).toLocaleDateString("en-GB", { dateStyle: "long" });
  return (
    <p className={styles.took}>
      {times(cost.calls)} in this run: {costly(cost)}, at list prices on {date}.
    </p>
  );
}

/** What was written down, one line each, with the exact entry behind each line. */
export function Entries({ events, empty }: { events: readonly Event[]; empty: string }) {
  if (events.length === 0) return <p>{empty}</p>;
  return (
    <ol className={styles.entries}>
      {events.map((e) => (
        <li key={e.seq}>
          <details>
            <summary>
              {summarize(e)}
              <small>
                {e.seq}. {e.type}, {new Date(e.ts).toLocaleTimeString("en-GB")}
              </small>
            </summary>
            <pre>{JSON.stringify(e, null, 2)}</pre>
          </details>
        </li>
      ))}
    </ol>
  );
}

/** The whole run as a file: the same events this page is drawn from, and all of them. */
export function DownloadRecord({ events }: { events: readonly Event[] }) {
  const first = events[0];
  if (!first) return null;
  function save() {
    const file = new Blob([JSON.stringify(events, null, 2)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(file);
    link.download = `${first?.run_id}.json`;
    link.click();
    URL.revokeObjectURL(link.href);
  }
  return (
    <button type="button" className={styles.download} onClick={save}>
      Download the record ({events.length} {events.length === 1 ? "entry" : "entries"})
    </button>
  );
}
