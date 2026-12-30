"use client";

import { House } from "@/house/House";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, use } from "react";
import { useRunStream } from "../useRunStream";
import { ApprovalCard, openQuestion } from "./ApprovalCard";
import { EventLog } from "./EventLog";

// One run, two drawings of it. Both are given the same `events` and nothing else,
// so neither can show something the other couldn't.
function Run({ id }: { id: string }) {
  const { events, connected } = useRunStream(id);
  const router = useRouter();
  const plain = useSearchParams().get("view") === "log";
  const other = `/runs/${id}${plain ? "" : "?view=log"}`;

  const nav = (
    <>
      <Link href="/" className="inline-flex min-h-11 items-center underline underline-offset-4">
        New request
      </Link>
      <button
        type="button"
        onClick={() => router.replace(other, { scroll: false })}
        className="min-h-11 font-semibold underline underline-offset-4"
      >
        {plain ? "Show the house" : "Show the log"}
      </button>
    </>
  );

  if (!plain) return <House events={events} connected={connected} header={nav} />;

  const asked = openQuestion(events);
  const terminal = events.find((e) => e.type === "run.completed" || e.type === "run.blocked");
  return (
    <main className="mx-auto w-full max-w-3xl px-6 py-6">
      <div className="flex justify-between text-sm">{nav}</div>
      <header className="mt-4 flex items-baseline justify-between gap-4">
        <h1 className="font-mono text-sm text-zinc-500">{id}</h1>
        <span className="text-xs text-zinc-500">
          {terminal
            ? terminal.type === "run.completed"
              ? "completed"
              : "blocked"
            : asked
              ? "waiting for you"
              : connected
                ? "running…"
                : "disconnected"}
        </span>
      </header>
      {asked && (
        <div className="mt-6 max-w-md rounded bg-[#fffaf3] p-6">
          <ApprovalCard key={asked.payload.approval_id} asked={asked} events={events} />
        </div>
      )}
      <EventLog events={events} />
    </main>
  );
}

export default function RunPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <Suspense>
      <Run id={id} />
    </Suspense>
  );
}
