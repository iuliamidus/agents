import type { z } from "zod";

// Registry gets populated in W1 session 2, when the event schema is designed.
export const eventSchemas = {} as const satisfies Record<string, z.ZodTypeAny>;

export type EventTypeName = keyof typeof eventSchemas;

export type ValidateEventResult =
  | { ok: true; type: EventTypeName; event: unknown }
  | { ok: false; error: string };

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
