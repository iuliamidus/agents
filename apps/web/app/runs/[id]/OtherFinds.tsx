"use client";

import { type Find, isStaged, money, otherFinds } from "@/lib/events";
import type { Event } from "@openhouse/schema";
import { useState } from "react";
import styles from "./finds.module.css";

/** With the one that was chosen, five to look at. */
const MOST = 4;

/** What else was found, with the Analyst's own reason for passing each one over. */
export function OtherFinds({ events, open }: { events: readonly Event[]; open: boolean }) {
  const chose = events.some((e) => e.type === "analyst.decided");
  const finds = otherFinds(events, chose ? MOST : MOST + 1);
  if (finds.length === 0) return null;
  return (
    <details className={styles.finds} open={open}>
      <summary>
        {chose ? "Next best" : "Closest finds"} ({finds.length})
      </summary>
      <p>Prices are from when we looked. We haven’t checked these with the shops.</p>
      <ol>
        {finds.map((f) => (
          <Item key={f.quote_id} find={f} linked={!isStaged(events)} />
        ))}
      </ol>
    </details>
  );
}

function Item({ find: { quote, title, price, reason }, linked }: { find: Find; linked: boolean }) {
  const [broken, setBroken] = useState(false);
  return (
    <li>
      <span className={styles.thumb}>
        {quote?.image_url && !broken && (
          // The name is right beside it, so a screen reader needn't hear it twice.
          <img
            src={quote.image_url}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setBroken(true)}
          />
        )}
      </span>
      <div>
        {linked && quote?.product_url ? (
          <a href={quote.product_url} target="_blank" rel="noopener noreferrer">
            {title}
          </a>
        ) : (
          <b>{title}</b>
        )}
        <p className={styles.price}>
          {money(price)}
          {quote && ` at ${quote.merchant}`}
          {quote?.availability === "out_of_stock" && ", out of stock"}
          {quote?.condition === "secondhand" && ", second-hand"}
          {quote?.ships_from_home === false && ", ships from abroad"}
        </p>
        <p>{reason}</p>
      </div>
    </li>
  );
}
