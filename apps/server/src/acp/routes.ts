import { type Context, Hono } from "hono";
import type { Db } from "../db.js";
import type { PaymentHandler } from "../payments/handler.js";
import {
  cancelCheckoutSession,
  completeCheckoutSession,
  createCheckoutSession,
  getCheckoutSession,
} from "./service.js";
import {
  API_VERSION,
  CancelCheckoutSessionRequest,
  CompleteCheckoutSessionRequest,
  CreateCheckoutSessionRequest,
} from "./types.js";

// Parse a JSON body and validate it against a Zod schema, returning either the
// parsed value or a 400 response body. Keeps the malformed-input path uniform.
async function readBody<T>(
  c: Context,
  schema: {
    safeParse: (v: unknown) => { success: true; data: T } | { success: false; error: unknown };
  },
): Promise<{ ok: true; data: T } | { ok: false }> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return { ok: false };
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return { ok: false };
  return { ok: true, data: parsed.data };
}

const badRequest = {
  messages: [
    { type: "error", code: "invalid", content_type: "plain", content: "malformed request body" },
  ],
};

// The ACP merchant endpoints. See docs/decisions.md for every deviation from the
// full spec at https://www.agenticcommerce.dev/docs/reference/checkout.
export function createAcpRoutes(db: Db, payments: PaymentHandler): Hono {
  const acp = new Hono();

  // Echo the protocol version we implement against on every response.
  acp.use("*", async (c, next) => {
    await next();
    c.header("API-Version", API_VERSION);
  });

  acp.post("/checkout_sessions", async (c) => {
    const body = await readBody(c, CreateCheckoutSessionRequest);
    if (!body.ok) return c.json(badRequest, 400);
    const result = createCheckoutSession(db, body.data);
    return c.json(result.body, result.status as 201 | 422);
  });

  acp.get("/checkout_sessions/:id", (c) => {
    const result = getCheckoutSession(db, c.req.param("id"));
    return c.json(result.body, result.status as 200 | 404);
  });

  acp.post("/checkout_sessions/:id/complete", async (c) => {
    const body = await readBody(c, CompleteCheckoutSessionRequest);
    if (!body.ok) return c.json(badRequest, 400);
    const result = await completeCheckoutSession(db, c.req.param("id"), body.data, payments);
    return c.json(result.body, result.status as 200 | 402 | 404 | 409 | 422 | 502);
  });

  acp.post("/checkout_sessions/:id/cancel", async (c) => {
    // Cancel body is optional; tolerate an empty/absent body.
    const parsed = CancelCheckoutSessionRequest.safeParse(
      await c.req.json().catch(() => undefined),
    );
    if (!parsed.success) return c.json(badRequest, 400);
    const result = cancelCheckoutSession(db, c.req.param("id"));
    return c.json(result.body, result.status as 200 | 404 | 405);
  });

  return acp;
}
