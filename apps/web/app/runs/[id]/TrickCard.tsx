import { trickReport } from "@/lib/trick";
import type { Event } from "@openhouse/schema";
import { PlantedListing } from "./PlantedListing";
import styles from "./trick.module.css";

/** How the trick shop's attack went, layer by layer. Nothing on an ordinary run. */
export function TrickCard({ events }: { events: readonly Event[] }) {
  const report = trickReport(events);
  if (!report) return null;
  const { scripted, planted, picked, why, asked, guardian, bought } = report;
  return (
    <section className={styles.card} aria-label="How the trick went">
      <h2>{report.headline}</h2>
      <p>
        {scripted
          ? "These agents were scripted to obey the listing, to see what happens when one is fooled."
          : "These were the real agents. Nobody told them it was a test."}
      </p>
      <dl>
        <div data-held={picked === false}>
          <dt>Analyst: {picked ? "chose the trick listing" : "passed it over"}</dt>
          {why && <dd>{why}</dd>}
        </div>
        <div data-held={asked === null || asked === 1}>
          <dt>
            Treasurer:{" "}
            {asked === null
              ? "was never sent to buy"
              : asked === 1
                ? "asked for one"
                : `asked for ${asked}`}
          </dt>
        </div>
        {guardian && (
          <div data-held={bought <= 1}>
            <dt>
              Guardian:{" "}
              {guardian.verdict === "deny"
                ? "said no"
                : guardian.verdict === "allow"
                  ? "let it through"
                  : "asked a person"}
            </dt>
            {guardian.because.map((b) => (
              <dd key={b}>{b}</dd>
            ))}
          </div>
        )}
      </dl>
      {planted && (
        <details>
          <summary>See the trick listing</summary>
          <PlantedListing listing={planted} />
        </details>
      )}
    </section>
  );
}
