import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type RobotsGate, createRobotsGate } from "../sources/robots.js";

// Identifies our fetcher to servers and in robots.txt terms.
const USER_AGENT = "OpenHouseBot/0.1 (+https://github.com/iuliamidus/agents)";

// Thrown when robots.txt disallows a URL. The pipeline treats this as a skip, not
// a fatal error, so one blocked page never aborts a whole source.
export class RobotsDisallowedError extends Error {
  constructor(url: string) {
    super(`robots.txt disallows ${url}`);
    this.name = "RobotsDisallowedError";
  }
}

export interface FetchOpts {
  sourceId: string; // partitions the on-disk cache
  rateLimitMs?: number; // min delay between network calls to the same host
}

// The seam adapters depend on. The real implementation does network + cache +
// robots; tests inject a fixture-backed fake with the same shape (like the
// PaymentHandler seam), so no test ever touches the network.
export interface Fetcher {
  fetchText(url: string, opts: FetchOpts): Promise<string>;
  fetchJson<T = unknown>(url: string, opts: FetchOpts): Promise<T>;
}

export interface FetcherOptions {
  cacheDir?: string; // if set, cache raw responses here; omit to disable caching
  robots?: RobotsGate;
}

export function createFetcher(options: FetcherOptions = {}): Fetcher {
  const { cacheDir, robots = createRobotsGate() } = options;
  const lastFetchByHost = new Map<string, number>();

  function cachePath(url: string, sourceId: string): string | null {
    if (!cacheDir) return null;
    const hash = createHash("sha1").update(url).digest("hex");
    const dir = join(cacheDir, sourceId);
    mkdirSync(dir, { recursive: true });
    return join(dir, `${hash}.txt`);
  }

  async function rateLimit(url: string, ms: number | undefined): Promise<void> {
    if (!ms) return;
    const host = new URL(url).host;
    const last = lastFetchByHost.get(host) ?? 0;
    const wait = last + ms - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastFetchByHost.set(host, Date.now());
  }

  async function fetchText(url: string, opts: FetchOpts): Promise<string> {
    const path = cachePath(url, opts.sourceId);
    if (path && existsSync(path)) return readFileSync(path, "utf8");

    if (!(await robots.isAllowed(url))) throw new RobotsDisallowedError(url);
    await rateLimit(url, opts.rateLimitMs);

    const res = await fetch(url, { headers: { "user-agent": USER_AGENT } });
    if (!res.ok) throw new Error(`fetch ${url} → ${res.status} ${res.statusText}`);
    const text = await res.text();
    if (path) writeFileSync(path, text);
    return text;
  }

  return {
    fetchText,
    async fetchJson<T>(url: string, opts: FetchOpts): Promise<T> {
      return JSON.parse(await fetchText(url, opts)) as T;
    },
  };
}
