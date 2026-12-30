"use client";

import type { Event } from "@openhouse/schema";
import { useState } from "react";
import styles from "./approval.module.css";

/** What was chosen, so a person can recognise it: the shop's picture, name and link. */
export function ProductCard({
  events,
  quantity = 1,
}: { events: readonly Event[]; quantity?: number }) {
  const chosen = events.find((e) => e.type === "analyst.decided")?.payload.chosen;
  const quote = events
    .filter((e) => e.type === "scout.candidate_added")
    .find((e) => e.payload.quote.quote_id === chosen?.quote_id)?.payload.quote;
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
      {chosen.url && (
        <a href={chosen.url} target="_blank" rel="noopener noreferrer" className={styles.shop}>
          See it at {new URL(chosen.url).hostname.replace(/^www\./, "")}
        </a>
      )}
    </>
  );
}
