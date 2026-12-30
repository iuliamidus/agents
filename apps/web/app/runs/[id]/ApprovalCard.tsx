"use client";

import { money } from "@/lib/events";
import type { Event } from "@openhouse/schema";
import { useEffect, useId, useState } from "react";
import styles from "./approval.module.css";

type Asked = Extract<Event, { type: "approval.requested" }>;
type Words = "yes" | "no" | "refresh";

/**
 * The question a run is waiting on, if it is waiting. Anything that happens
 * afterwards is the answer, so a replay of an old run never asks again.
 */
export function openQuestion(events: readonly Event[]): Asked | null {
  const last = events.at(-1);
  return last?.type === "approval.requested" ? last : null;
}

/** Give each question its own `key`, so a refresh starts with an empty passcode. */
export function ApprovalCard({ asked, events }: { asked: Asked; events: readonly Event[] }) {
  const { action, reason, approval_id, expires_at } = asked.payload;
  const title = events.find((e) => e.type === "analyst.decided")?.payload.chosen.title;
  const human = events.find((e) => e.type === "run.created")?.payload.mode === "human";
  const [passcode, setPasscode] = useState("");
  const [sending, setSending] = useState<Words | null>(null);
  const [error, setError] = useState<string | null>(null);
  const left = useSecondsLeft(expires_at);
  const over = left === 0;
  const field = useId();

  async function say(answer: Words) {
    if (sending) return;
    if (answer !== "refresh" && !passcode) return setError("Type your passcode first.");
    setSending(answer);
    setError(null);
    try {
      const res = await fetch(`/api/runs/${asked.run_id}/approval`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ approval_id, answer, ...(answer !== "refresh" && { passcode }) }),
      });
      setPasscode("");
      // Accepted: the next event replaces this card, so it stays busy until then.
      if (res.ok) return;
      const body = await res.json().catch(() => null);
      setError(body?.error ?? "Could not reach the agent server.");
    } catch {
      setError("Could not reach the agent server.");
    }
    setSending(null);
  }

  return (
    <section className={styles.card} aria-label="Waiting for your answer">
      <h2>May we buy this?</h2>
      <p className={styles.item}>
        {action.quantity > 1 && `${action.quantity} × `}
        {title ?? "The chosen item"}
      </p>
      <p className={styles.price}>
        <strong>{money(action.amount)}</strong> at {action.merchant}
      </p>

      <h3>Why we’re asking</h3>
      <ul>
        {reason.split("; ").map((r) => (
          <li key={r}>{r}</li>
        ))}
      </ul>

      <div className={styles.clock}>
        {/* Not announced every second; the time it ends is in the label. */}
        <span role="timer" aria-live="off">
          {over ? "Time’s up. Nothing was bought." : `${clock(left)} left to answer`}
        </span>
        <button type="button" disabled={over || sending !== null} onClick={() => say("refresh")}>
          {sending === "refresh" ? "Checking the price" : "Refresh"}
        </button>
      </div>

      <form
        // Enter doesn't answer: pressing it by habit shouldn't buy anything.
        onSubmit={(e) => e.preventDefault()}
      >
        <label htmlFor={field}>Your passcode</label>
        {/* Hidden by its style, not its type, so that no browser offers to save it.
            Whoever controls this browser must not be able to answer for you. */}
        <input
          id={field}
          type="text"
          className={styles.secret}
          value={passcode}
          onChange={(e) => setPasscode(e.target.value)}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          disabled={over || sending !== null}
        />
        <div className={styles.answers}>
          <button
            type="button"
            className={styles.yes}
            disabled={over || sending !== null}
            onClick={() => say("yes")}
          >
            {sending === "yes" ? "Checking once more" : human ? "Yes, get the link" : "Yes, buy it"}
          </button>
          <button
            type="button"
            className={styles.no}
            disabled={over || sending !== null}
            onClick={() => say("no")}
          >
            No
          </button>
        </div>
      </form>
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      <p className={styles.note}>
        {human
          ? "You pay at the shop yourself. A yes only gets you its link."
          : "This is a practice purchase. No real money moves."}{" "}
        If the price has gone up when you say yes, we stop.
      </p>
    </section>
  );
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

function useSecondsLeft(until: string | null): number {
  const end = until ? Date.parse(until) : Number.POSITIVE_INFINITY;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);
  return Math.max(0, Math.ceil((end - now) / 1000));
}
