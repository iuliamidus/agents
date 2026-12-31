"use client";

import { describeShopper } from "@/lib/events";
import { REGIONS, type Region, type RunMode } from "@openhouse/schema";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Backdrop } from "./Backdrop";
import { Front, centreOnDoor } from "./Front";
import { Preferences, toShopper, useSavedPreferences } from "./Preferences";
import styles from "./house.module.css";

// The home page: the same house in the same place as on a run's page, with the
// front shut. A request is posted through the door, and the run's page opens it.

const FLIGHT_MS = 1000;
const NO_SERVER = "Could not reach the agent server. Is `pnpm dev` running?";

type Post = { state: "writing"; error?: string } | { state: "posting" };

const ENDINGS: Record<RunMode, { label: string; note: string }> = {
  human: {
    label: "Give me the shop’s link",
    note: "Nothing is bought. You get a link, and you decide whether to pay.",
  },
  sandbox: {
    label: "Practise a purchase",
    note: "A pretend payment in a test shop. No real money moves.",
  },
};

export function FrontDoor() {
  const router = useRouter();
  const scroller = useRef<HTMLDivElement>(null);
  const [brief, setBrief] = useState("");
  const [region, setRegion] = useState<Region>("uk");
  const [mode, setMode] = useState<RunMode>("human");
  const [post, setPost] = useState<Post>({ state: "writing" });
  const [saved, setSaved] = useSavedPreferences();
  const [editing, setEditing] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const shopper = toShopper(saved);
  const posting = post.state === "posting";
  // State only changes on the next render, too late to stop a double click, and
  // every request sent is a run that costs money.
  const sent = useRef(false);

  useEffect(() => centreOnDoor(scroller.current), []);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (sent.current) return;
    sent.current = true;
    setPost({ state: "posting" });
    setEditing(false);
    centreOnDoor(scroller.current);
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const landed = new Promise((done) => setTimeout(done, calm ? 0 : FLIGHT_MS));
    const failed = (error: string) => {
      sent.current = false;
      setPost({ state: "writing", error });
    };
    try {
      const res = await fetch("/api/runs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ brief, region, mode, shopper }),
      });
      // When the server is down, the proxy answers with plain text rather than JSON.
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.run_id) {
        return failed(body?.error ?? NO_SERVER);
      }
      await landed;
      router.push(`/runs/${body.run_id}`);
    } catch {
      failed(NO_SERVER);
    }
  }

  return (
    <main className={styles.house}>
      <div ref={scroller} data-scroller className={styles.scroller}>
        <div className={styles.world}>
          <Backdrop />
          <Front opened={false} />
          <svg
            aria-hidden="true"
            viewBox="-19 -13 38 26"
            className={`${styles.posted} ${posting ? styles.flying : ""}`}
          >
            <rect x="-18" y="-12" width="36" height="24" fill="#f3e8d8" />
            <path d="M-18 -12 L0 3 L18 -12" fill="none" stroke="#a89680" strokeWidth="1.5" />
            <circle cy="2" r="4" fill="#e2614f" />
          </svg>
        </div>
      </div>

      <h1 className={styles.sign}>
        <span>Open</span> <span>House</span>
      </h1>
      <nav className={styles.top}>
        <span />
        <span className={styles.links}>
          <Link
            href="/trick-shop"
            className="inline-flex min-h-11 items-center underline underline-offset-4"
          >
            Trick shop
          </Link>
          <Link
            href="/runs"
            className="inline-flex min-h-11 items-center underline underline-offset-4"
          >
            Past requests
          </Link>
        </span>
      </nav>

      {editing && (
        <Preferences
          draft={saved}
          onChange={setSaved}
          onClose={() => {
            setEditing(false);
            opener.current?.focus();
          }}
        />
      )}

      <form onSubmit={send} className={styles.request}>
        <p className={styles.purpose}>
          AI agents shop for you, in plain sight. See every step, every reason and every check.
        </p>
        <label>
          What should we look for?
          <input
            value={brief}
            onChange={(e) => setBrief(e.target.value)}
            placeholder="A warm wool jumper, under £80"
            required
            minLength={3}
            maxLength={500}
            autoComplete="off"
            readOnly={posting}
          />
        </label>
        <div className={styles.field}>
          <span id="preferences-label">Your preferences</span>
          <button
            ref={opener}
            id="preferences-value"
            type="button"
            className={styles.opener}
            aria-labelledby="preferences-label preferences-value"
            aria-expanded={editing}
            aria-controls="preferences"
            disabled={posting}
            onClick={() => setEditing(!editing)}
          >
            {describeShopper(shopper) || "None saved"}
          </button>
        </div>
        {/* Chosen up front, as in any shop: it fixes the currency for the whole
            run, and nothing anywhere converts. */}
        <label>
          Shopping in
          <select value={region} onChange={(e) => setRegion(e.target.value as Region)}>
            {(Object.keys(REGIONS) as Region[]).map((r) => (
              <option key={r} value={r}>
                {REGIONS[r].label} ({REGIONS[r].currency})
              </option>
            ))}
          </select>
        </label>
        <label>
          At the end
          <select value={mode} onChange={(e) => setMode(e.target.value as RunMode)}>
            {(Object.keys(ENDINGS) as RunMode[]).map((m) => (
              <option key={m} value={m}>
                {ENDINGS[m].label}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" disabled={posting}>
          {posting ? "Posting" : "Post it"}
        </button>
        {post.state === "writing" && post.error ? (
          <p role="alert">{post.error}</p>
        ) : (
          <p>{ENDINGS[mode].note}</p>
        )}
      </form>
    </main>
  );
}
