// Fetching a page that a model chose.
//
// The address comes from web search results, so treat it as hostile: a link can
// point at our own network, redirect there, or answer forever. Every hop must be
// https on the default port, resolve only to public addresses, and pass
// robots.txt, all within one time limit and one size limit.
//
// This uses node:https rather than fetch() for one reason. Its `lookup` hook lets
// us check the very addresses the socket then connects to. Resolving the name,
// checking it, and handing the URL to fetch() would resolve it a second time, and
// a hostile name server can give a different answer the second time.

import { type LookupAddress, lookup as dnsLookup } from "node:dns";
import type { IncomingMessage } from "node:http";
import { request } from "node:https";
import { BlockList, type LookupFunction, isIP } from "node:net";
import type { Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { DISALLOW_ALL, createRobotsGate } from "./robots.js";

export const USER_AGENT = "OpenHouseBot/0.1 (+https://github.com/iuliamidus/agents)";
const TIMEOUT_MS = 8_000;
const MAX_BYTES = 3_000_000;
const MAX_REDIRECTS = 3;

// IANA special-purpose ranges (RFC 6890): private, loopback, link-local (where
// cloud metadata services live), carrier NAT, documentation, multicast, reserved.
const blockedV4 = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const) {
  blockedV4.addSubnet(net, bits, "ipv4");
}
// IPv6 is the other way round: only global unicast is public, less the parts of
// it that are reserved or that tunnel to an IPv4 address we would not see.
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
const blockedV6 = new BlockList();
blockedV6.addSubnet("2001::", 23, "ipv6");
blockedV6.addSubnet("2001:db8::", 32, "ipv6");
blockedV6.addSubnet("2002::", 16, "ipv6");

export function isPublicAddress(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) return !blockedV4.check(ip, "ipv4");
  if (version === 6) return globalV6.check(ip, "ipv6") && !blockedV6.check(ip, "ipv6");
  return false;
}

const publicLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses: LookupAddress[]) => {
    const first = addresses?.[0];
    if (err || !first) return callback(err ?? new Error(`no address for ${hostname}`), "", 4);
    if (!addresses.every((a) => isPublicAddress(a.address))) {
      return callback(new Error(`refused: ${hostname} is not a public address`), "", 4);
    }
    if (options.all) return callback(null, addresses);
    return callback(null, first.address, first.family);
  });
};

function assertFetchable(url: URL): void {
  if (url.protocol !== "https:" || url.port !== "") {
    throw new Error(`refused: ${url.origin} is not https on the default port`);
  }
  if (url.username || url.password) throw new Error("refused: the address contains a login");
  // `lookup` is never called for a literal address, so check those here.
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) && !isPublicAddress(host)) {
    throw new Error(`refused: ${host} is not a public address`);
  }
}

interface Reply {
  status: number;
  location: string | null;
  text: string;
}

// A GET, or a POST when there is a JSON body to send.
async function send(url: URL, signal: AbortSignal, body?: string): Promise<Reply> {
  assertFetchable(url);
  const res = await new Promise<IncomingMessage>((resolve, reject) => {
    request(
      url,
      {
        lookup: publicLookup,
        signal,
        method: body === undefined ? "GET" : "POST",
        headers: {
          "user-agent": USER_AGENT,
          "accept-encoding": "gzip, br, deflate",
          ...(body === undefined
            ? { accept: "text/html,text/plain;q=0.9" }
            : {
                accept: "application/json, text/event-stream",
                "content-type": "application/json",
                "content-length": Buffer.byteLength(body),
              }),
        },
      },
      resolve,
    )
      .on("error", reject)
      .end(body);
  });
  const status = res.statusCode ?? 0;
  if (status !== 200) {
    res.destroy();
    return { status, location: res.headers.location ?? null, text: "" };
  }

  // The limit counts decompressed bytes, so a small compressed bomb still trips it.
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of decompress(res)) {
    size += (chunk as Buffer).length;
    if (size > MAX_BYTES) {
      res.destroy();
      throw new Error("the page is too large");
    }
    chunks.push(chunk as Buffer);
  }
  return { status, location: null, text: Buffer.concat(chunks).toString("utf8") };
}

function decompress(res: IncomingMessage): Readable {
  const encoding = String(res.headers["content-encoding"] ?? "").toLowerCase();
  const decoder =
    encoding === "gzip"
      ? createGunzip()
      : encoding === "br"
        ? createBrotliDecompress()
        : encoding === "deflate"
          ? createInflate()
          : null;
  if (!decoder) return res;
  res.on("error", (err) => decoder.destroy(err));
  return res.pipe(decoder);
}

export interface Page {
  /** Where the page ended up, after any redirects. */
  url: string;
  text: string;
}

export type PageGetter = (url: string) => Promise<Page>;
/** Sends JSON and hands back the answer, whatever its status. Follows no redirects. */
export type JsonPoster = (url: string, body: unknown) => Promise<{ status: number; text: string }>;

export const createPageGetter = (fetchOne: typeof send = send) => createWeb(fetchOne).getPage;

export function createWeb(fetchOne: typeof send = send): {
  getPage: PageGetter;
  postJson: JsonPoster;
} {
  async function follow(
    start: string,
    signal: AbortSignal,
    check?: (url: string) => Promise<void>,
  ): Promise<{ url: string; reply: Reply }> {
    let url = new URL(start);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      await check?.(url.href);
      const reply = await fetchOne(url, signal).catch((err: unknown) => {
        throw signal.aborted ? new Error("the site took too long to answer") : err;
      });
      if (reply.status < 300 || reply.status >= 400 || !reply.location) {
        return { url: url.href, reply };
      }
      url = new URL(reply.location, url);
    }
    throw new Error("too many redirects");
  }

  const robots = createRobotsGate(async (url) => {
    try {
      const { reply } = await follow(url, AbortSignal.timeout(TIMEOUT_MS));
      if (reply.status === 200) return reply.text;
      // 4xx means the site has no rules. Anything else means we can't know them.
      return reply.status >= 400 && reply.status < 500 ? null : DISALLOW_ALL;
    } catch {
      return DISALLOW_ALL;
    }
  });

  const assertWelcome = async (url: string) => {
    // Before robots, so a refused address is never contacted at all.
    assertFetchable(new URL(url));
    if (!(await robots.isAllowed(url))) throw new Error("the site's robots.txt disallows it");
  };

  return {
    async getPage(start) {
      const signal = AbortSignal.timeout(TIMEOUT_MS);
      const { url, reply } = await follow(start, signal, assertWelcome);
      if (reply.status !== 200) throw new Error(`the site answered ${reply.status}`);
      return { url, text: reply.text };
    },
    async postJson(url, body) {
      await assertWelcome(url);
      const signal = AbortSignal.timeout(TIMEOUT_MS);
      const { status, text } = await fetchOne(new URL(url), signal, JSON.stringify(body)).catch(
        (err: unknown) => {
          throw signal.aborted ? new Error("the site took too long to answer") : err;
        },
      );
      return { status, text };
    },
  };
}
