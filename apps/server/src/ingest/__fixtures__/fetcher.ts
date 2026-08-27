import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Fetcher } from "../fetcher.js";

// A fixture-backed Fetcher for tests: maps URLs to canned responses so no test
// ever touches the network (same seam as the real createFetcher). Unmapped URLs
// that look like Shopify pagination return an empty page, so the paginator stops.
export function fixtureFetcher(routes: Record<string, string>): Fetcher {
  async function fetchText(url: string): Promise<string> {
    const body = routes[url];
    if (body !== undefined) return body;
    if (url.includes("/products.json")) return JSON.stringify({ products: [] });
    throw new Error(`no fixture for ${url}`);
  }
  return {
    fetchText,
    async fetchJson<T>(url: string): Promise<T> {
      return JSON.parse(await fetchText(url)) as T;
    },
  };
}

// Read a fixture file by its bare name — fixtures are siblings of this module in
// the __fixtures__ directory, so callers pass e.g. "shopify-products.json".
export function readFixture(name: string): string {
  return readFileSync(fileURLToPath(new URL(name, import.meta.url)), "utf8");
}
