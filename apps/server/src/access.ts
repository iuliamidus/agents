// Who can reach this server, and who can make it do something.
//
// A run costs money and an approval spends it, and there are no user accounts. So
// the server listens on this computer only, and refuses to act for other websites.

import type { MiddlewareHandler } from "hono";

type Env = Record<string, string | undefined>;

/** Where to listen. Set OPENHOUSE_HOST=0.0.0.0 to let other devices in. */
export const hostFrom = (env: Env): string => env.OPENHOUSE_HOST || "127.0.0.1";

/** Where our pages live, plus OPENHOUSE_WEB_ORIGIN if they are opened from elsewhere. */
export const webOriginsFrom = (env: Env): string[] => [
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  ...(env.OPENHOUSE_WEB_ORIGIN ? [env.OPENHOUSE_WEB_ORIGIN.replace(/\/$/, "")] : []),
];

/**
 * Any page open in your browser can send requests to this computer. The browser
 * says which site a request came from, and a page can't fake that. It also lets a
 * page post a plain form without asking us first, but never JSON.
 *
 * A request with no origin isn't from a web page: it is a program on this computer.
 */
export function ownPagesOnly(origins: string[]): MiddlewareHandler {
  return async (c, next) => {
    if (c.req.method === "GET" || c.req.method === "HEAD") return next();
    const origin = c.req.header("origin");
    if (origin !== undefined && !origins.includes(origin)) {
      return c.json({ error: "this request came from another site" }, 403);
    }
    if (!/^application\/json\b/i.test(c.req.header("content-type") ?? "")) {
      return c.json({ error: "send JSON, with content-type: application/json" }, 403);
    }
    return next();
  };
}
