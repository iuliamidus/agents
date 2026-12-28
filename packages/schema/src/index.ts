import type { z } from "zod";
import { type Event, type EventTypeName, eventSchemas } from "./events";

export * from "./primitives";
export * from "./quotes";
export * from "./policy";
export * from "./audit";
export { Event, eventSchemas, RejectedCandidate } from "./events";
export type { EventTypeName } from "./events";

// `event` is the fully-typed `Event` union, not `unknown`: validation is the one
// place that has proved what the value is, so it is also the place that should
// hand back a usable type. Callers that had to cast after validating were
// re-introducing exactly the uncertainty the check just removed.
export type ValidateEventResult =
  | { ok: true; type: EventTypeName; event: Event }
  | { ok: false; error: string };

// Validate an unknown value against the event registry by dispatching on `type`.
// Used at every app edge where an event enters the system (agent emitter, SSE
// boundary, DB read) so no malformed event reaches a renderer or the audit log.
export function validateEvent(input: unknown): ValidateEventResult {
  if (typeof input !== "object" || input === null || !("type" in input)) {
    return { ok: false, error: "missing type" };
  }
  const type = (input as { type: unknown }).type;
  if (typeof type !== "string") {
    return { ok: false, error: "type must be a string" };
  }
  const schema = (eventSchemas as Record<string, z.ZodTypeAny>)[type];
  if (!schema) {
    return { ok: false, error: `unknown event type: ${type}` };
  }
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.message };
  }
  // Safe: every member of `eventSchemas` is a member of the `Event` union, so a
  // value that parsed against one of them is an `Event`. TypeScript cannot see
  // that through the string-keyed lookup above.
  return { ok: true, type: type as EventTypeName, event: parsed.data as Event };
}
