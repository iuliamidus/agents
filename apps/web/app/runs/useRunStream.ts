"use client";

import { type Event, eventSchemas, validateEvent } from "@openhouse/schema";
import { useEffect, useState } from "react";

// Tail a run's event stream.
//
// The renderer subscribes to exactly the event types the schema declares — the
// list is derived from the registry, never hardcoded here. That is the
// two-renderer rule at this boundary: if an event type is not in the schema, no
// renderer can invent it, and if it is, both renderers see it.
//
// Every frame is re-validated on arrival. The server validated it on the way
// into the log, but a renderer that trusts its input is a renderer that breaks
// in a demo when something upstream changes shape.

export type RunStatus = "running" | "waiting" | "completed" | "blocked" | "failed";

export function useRunStream(runId: string): { events: Event[]; connected: boolean } {
  const [events, setEvents] = useState<Event[]>([]);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    const source = new EventSource(`/api/runs/${runId}/events`);

    const onEvent = (raw: MessageEvent<string>) => {
      const result = validateEvent(JSON.parse(raw.data));
      if (!result.ok) {
        console.warn("dropping unrecognized event frame:", result.error);
        return;
      }
      const event = result.event;
      // The server ends the stream with the run. Without this the browser would
      // take that for a dropped connection and replay the whole run every few seconds.
      if (event.type === "run.completed" || event.type === "run.blocked") source.close();
      setEvents((prev) =>
        // The stream replays persisted events before subscribing to live ones,
        // so a client that connects late still sees the whole run. That overlap
        // is expected; `seq` is the per-run ordinal that de-duplicates it.
        prev.some((e) => e.seq === event.seq)
          ? prev
          : [...prev, event].sort((a, b) => a.seq - b.seq),
      );
    };

    for (const type of Object.keys(eventSchemas)) {
      source.addEventListener(type, onEvent as EventListener);
    }
    source.onopen = () => setConnected(true);
    source.onerror = () => setConnected(false);

    return () => source.close();
  }, [runId]);

  return { events, connected };
}
