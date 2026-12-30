"use client";

import { Shopper } from "@openhouse/schema";
import { useEffect, useRef, useState } from "react";
import styles from "./house.module.css";

// What the shopper wants remembered between requests. Kept in this browser and
// nowhere else, until a request is sent: then it goes on that run's record.

const KEY = "openhouse.shopper";
export interface Draft {
  shopping_for: Shopper["shopping_for"];
  size: string;
  notes: string;
}
const EMPTY: Draft = { shopping_for: null, size: "", notes: "" };

/** What to send, or null if nothing was filled in. */
export function toShopper({ shopping_for, size, notes }: Draft): Shopper | null {
  const shopper = { shopping_for, size: size.trim() || null, notes: notes.trim() || null };
  return shopper.shopping_for || shopper.size || shopper.notes ? shopper : null;
}

export function useSavedPreferences(): [Draft, (next: Draft) => void] {
  const [draft, setDraft] = useState(EMPTY);
  // Read after the first render, because the server can't know what's in here.
  useEffect(() => {
    try {
      const saved = Shopper.safeParse(JSON.parse(localStorage.getItem(KEY) ?? "null"));
      if (saved.success) {
        const { shopping_for, size, notes } = saved.data;
        setDraft({ shopping_for, size: size ?? "", notes: notes ?? "" });
      }
    } catch {
      // Storage is off or unreadable. They can still be typed in for this visit.
    }
  }, []);
  return [
    draft,
    (next) => {
      setDraft(next);
      try {
        const shopper = toShopper(next);
        if (shopper) localStorage.setItem(KEY, JSON.stringify(shopper));
        else localStorage.removeItem(KEY);
      } catch {}
    },
  ];
}

export function Preferences({
  draft,
  onChange,
  onClose,
}: { draft: Draft; onChange: (next: Draft) => void; onClose: () => void }) {
  const first = useRef<HTMLSelectElement>(null);
  useEffect(() => first.current?.focus(), []);
  return (
    // Outside the request's own form, so pressing Enter in here can't send it.
    <aside
      id="preferences"
      className={`${styles.panel} ${styles.fields}`}
      aria-label="Your preferences"
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
    >
      <button type="button" className={styles.close} onClick={onClose}>
        Done
      </button>
      <h2>Your preferences</h2>
      <p>Used only when they matter, as with clothes. What you ask for always comes first.</p>
      <label>
        Shopping for
        <select
          ref={first}
          value={draft.shopping_for ?? ""}
          onChange={(e) =>
            onChange({ ...draft, shopping_for: (e.target.value || null) as Draft["shopping_for"] })
          }
        >
          <option value="">Anyone</option>
          <option value="women">Women</option>
          <option value="men">Men</option>
          <option value="children">Children</option>
        </select>
      </label>
      <label>
        Size
        <input
          value={draft.size}
          onChange={(e) => onChange({ ...draft, size: e.target.value })}
          maxLength={60}
          placeholder="UK 12, shoes 39"
          autoComplete="off"
        />
      </label>
      <label>
        Likes and dislikes
        <textarea
          value={draft.notes}
          onChange={(e) => onChange({ ...draft, notes: e.target.value })}
          maxLength={200}
          rows={3}
          placeholder="Earthy colours, no polyester"
        />
      </label>
      <p className={styles.small}>
        Remembered in this browser. Sent with each request, and kept on its record.
      </p>
      {toShopper(draft) && (
        <button type="button" className={styles.clear} onClick={() => onChange(EMPTY)}>
          Clear all
        </button>
      )}
    </aside>
  );
}
