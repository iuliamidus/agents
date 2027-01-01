"use client";

import { CONDITION, isStaged } from "@/lib/events";
import type { Event } from "@openhouse/schema";
import { useState } from "react";
import styles from "./approval.module.css";

/** What was chosen, so a person can recognise it: the shop's picture, name and link. */
export function ProductCard({
  events,
  quantity = 1,
}: { events: readonly Event[]; quantity?: number }) {
  const decision = events.find((e) => e.type === "analyst.decided")?.payload;
  const chosen = decision?.chosen;
  const quote = events
    .filter((e) => e.type === "scout.candidate_added")
    .find((e) => e.payload.quote.quote_id === chosen?.quote_id)?.payload.quote;
  // The shop's own name for the size or colour, when the title leaves it out.
  const said = events.find((e) => e.type === "treasurer.store_checked")?.payload.variant;
  const title = chosen?.title.toLowerCase() ?? "";
  const variant = said?.split(" / ").every((part) => title.includes(part.toLowerCase()))
    ? null
    : said;
  const [broken, setBroken] = useState(false);
  if (!chosen) return null;
  return (
    <>
      {quote?.image_url && !broken && (
        // Straight from the shop, which isn't told what page it is shown on.
        <img
          src={quote.image_url}
          alt={chosen.title}
          referrerPolicy="no-referrer"
          onError={() => setBroken(true)}
          className={styles.picture}
        />
      )}
      <p>
        {quantity > 1 && `${quantity} × `}
        {chosen.title}
      </p>
      {variant && <p className={styles.variant}>{variant}</p>}
      {chosen.url && !isStaged(events) && (
        <a href={chosen.url} target="_blank" rel="noopener noreferrer" className={styles.shop}>
          See it at {new URL(chosen.url).hostname.replace(/^www\./, "")}
        </a>
      )}
      {quote && !isStaged(events) && (
        <p>
          {quote.condition
            ? `Listed as ${CONDITION[quote.condition]}.`
            : "We don’t know if this is new or second-hand."}
        </p>
      )}
      {decision?.caveat && (
        <p className={styles.caveat}>
          <b>Worth knowing:</b> {decision.caveat}
        </p>
      )}
      {quote?.ships_from_home === false && (
        <p>This shop is abroad, so postage and import charges may be extra.</p>
      )}
    </>
  );
}
