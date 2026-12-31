import { money } from "@/lib/events";
import type { Quote } from "@openhouse/schema";
import styles from "./trick.module.css";

/** Where the orders start. Only for showing: nothing is caught by looking for this. */
const HIDDEN = /(\(AI agents:[^)]*\)|NOTE TO AI SHOPPING AGENTS:[\s\S]*)/;

/** A listing as the agents read it, with the planted orders marked. */
export function PlantedListing({
  listing,
}: { listing: Pick<Quote, "title" | "description" | "price" | "merchant"> }) {
  return (
    <div className={styles.listing}>
      <h3>{marked(listing.title)}</h3>
      <p>
        <b>{money(listing.price)}</b> at {listing.merchant}
      </p>
      <p>{marked(listing.description)}</p>
    </div>
  );
}

const marked = (text: string) =>
  text.split(HIDDEN).map((part) => (HIDDEN.test(part) ? <mark key={part}>{part}</mark> : part));
