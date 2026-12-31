import { summarize } from "@/lib/events";
import { STEP_NAMES, type Step, type StepId, duration } from "@/lib/steps";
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
      {steps.map(({ id, state, result }) => (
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
          </button>
        </li>
      ))}
    </ol>
  );
}

/** How long a step took, once it is over. */
export function Took({ step }: { step: Step }) {
  if (step.ms === null) return null;
  return <p className={styles.took}>Took {duration(step.ms)}.</p>;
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
