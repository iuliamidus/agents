import type { z } from "zod";
import { type EventTypeName, eventSchemas } from "./events.js";

export * from "./primitives.js";
export * from "./products.js";
export { Event, eventSchemas } from "./events.js";
export type { EventTypeName } from "./events.js";

export type ValidateEventResult =
  | { ok: true; type: EventTypeName; event: unknown }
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
  return { ok: true, type: type as EventTypeName, event: parsed.data };
}
