"use client";

import { REGIONS, type Region, type RunMode } from "@openhouse/schema";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

interface RunRow {
  id: string;
  brief: string;
  status: string;
  createdAt: string;
}

const STATUS_STYLES: Record<string, string> = {
  running: "text-sky-600 dark:text-sky-400",
  completed: "text-emerald-600 dark:text-emerald-400",
  blocked: "text-amber-600 dark:text-amber-400",
  failed: "text-rose-600 dark:text-rose-400",
};

export default function RunsPage() {
  const router = useRouter();
  const [runs, setRuns] = useState<RunRow[]>([]);
  const [brief, setBrief] = useState("");
  const [region, setRegion] = useState<Region>("uk");
  const [mode, setMode] = useState<RunMode>("human");
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    fetch("/api/runs")
      .then((r) => r.json())
      .then((d) => setRuns(d.runs ?? []))
      .catch(() => setError("Could not reach the agent server. Is `pnpm dev` running?"));
  }, []);

  async function start(e: React.FormEvent) {
    e.preventDefault();
    setStarting(true);
    setError(null);
    try {
      const res = await fetch("/api/runs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ brief, region, mode }),
      });
      const body = await res.json();
      if (!res.ok) {
        // 503 means no ANTHROPIC_API_KEY: a specific, fixable state, so say
        // which one it is rather than "something went wrong".
        setError(body.error ?? `Run could not be started (${res.status}).`);
        return;
      }
      router.push(`/runs/${body.run_id}`);
    } catch {
      setError("Could not reach the agent server. Is `pnpm dev` running?");
    } finally {
      setStarting(false);
    }
  }

  return (
    <main className="mx-auto max-w-3xl px-6 py-12">
      <Link href="/" className="text-sm text-zinc-500 underline underline-offset-4">
        ← home
      </Link>

      <h1 className="mt-4 text-2xl font-semibold tracking-tight">Runs</h1>

      <form onSubmit={start} className="mt-6 flex flex-wrap gap-2">
        <input
          value={brief}
          onChange={(e) => setBrief(e.target.value)}
          placeholder="a warm wool jumper for winter walks, under £80"
          required
          minLength={3}
          maxLength={500}
          className="min-w-64 flex-1 rounded-md border border-zinc-300 bg-transparent px-3 py-2 text-sm dark:border-zinc-700"
        />
        {/* The region is chosen up front, as on any storefront — it fixes the
            currency for the whole run, and nothing anywhere converts. */}
        <select
          value={region}
          onChange={(e) => setRegion(e.target.value as Region)}
          className="rounded-md border border-zinc-300 bg-transparent px-3 py-2 text-sm dark:border-zinc-700"
        >
          {(Object.keys(REGIONS) as Region[]).map((r) => (
            <option key={r} value={r}>
              {REGIONS[r].label} ({REGIONS[r].currency})
            </option>
          ))}
        </select>
        <select
          value={mode}
          onChange={(e) => setMode(e.target.value as RunMode)}
          aria-label="How the run ends"
          className="rounded-md border border-zinc-300 bg-transparent px-3 py-2 text-sm dark:border-zinc-700"
        >
          <option value="human">Give me the shop's link</option>
          <option value="sandbox">Test purchase (no real order)</option>
        </select>
        <button
          type="submit"
          disabled={starting}
          className="rounded-md bg-zinc-900 px-4 py-2 text-sm text-white disabled:opacity-50 dark:bg-white dark:text-zinc-900"
        >
          {starting ? "Starting…" : "Run"}
        </button>
      </form>

      {error && <p className="mt-3 text-sm text-rose-600 dark:text-rose-400">{error}</p>}

      <ul className="mt-8 divide-y divide-zinc-200 dark:divide-zinc-800">
        {runs.map((run) => (
          <li key={run.id}>
            <Link href={`/runs/${run.id}`} className="flex items-baseline gap-3 py-3 text-sm">
              <span className={`w-20 shrink-0 text-xs ${STATUS_STYLES[run.status] ?? ""}`}>
                {run.status}
              </span>
              <span className="min-w-0 flex-1 truncate">{run.brief}</span>
              <span className="shrink-0 text-xs text-zinc-400">
                {new Date(run.createdAt).toLocaleString()}
              </span>
            </Link>
          </li>
        ))}
      </ul>

      {runs.length === 0 && !error && (
        <p className="mt-8 text-sm text-zinc-500">No runs yet. Start one above.</p>
      )}
    </main>
  );
}
