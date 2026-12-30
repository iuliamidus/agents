"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

interface RunRow {
  id: string;
  brief: string;
  status: string;
  createdAt: string;
}

// "blocked" is the system doing its job, so it doesn't read as a fault.
const STATUS: Record<string, string> = {
  running: "Still going",
  waiting: "Waiting for you",
  completed: "Finished",
  blocked: "Stopped",
  failed: "Went wrong",
};

const when = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });

export default function RunsPage() {
  const [runs, setRuns] = useState<RunRow[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    fetch("/api/runs")
      .then((r) => r.json())
      .then((d) => setRuns(d.runs ?? []))
      .catch(() => setError(true));
  }, []);

  return (
    <main className="min-h-dvh bg-[#1a1322] px-5 py-6 text-[#f7efe3]">
      <div className="mx-auto max-w-3xl">
        <Link href="/" className="inline-flex min-h-11 items-center underline underline-offset-4">
          Back to the front door
        </Link>
        <h1 className="mt-8 font-(family-name:--font-display) text-5xl">Past requests</h1>

        {error && (
          <p role="alert" className="mt-8 text-[#ffb4a8]">
            Could not reach the agent server. Is `pnpm dev` running?
          </p>
        )}
        {runs?.length === 0 && (
          <p className="mt-8">Nothing yet. Post your first request at the front door.</p>
        )}

        <ul className="mt-8 border-b border-[#4a3a55]">
          {runs?.map((run) => (
            <li key={run.id} className="border-t border-[#4a3a55]">
              <Link
                href={`/runs/${run.id}`}
                className="group grid gap-x-6 gap-y-1 py-4 sm:grid-cols-[1fr_auto] sm:items-baseline"
              >
                <span className="font-(family-name:--font-display) text-xl leading-snug underline-offset-4 wrap-anywhere group-hover:underline">
                  {run.brief}
                </span>
                <span className="text-sm text-[#cbbfcf]">
                  {STATUS[run.status] ?? run.status}, {when.format(new Date(run.createdAt))}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}
