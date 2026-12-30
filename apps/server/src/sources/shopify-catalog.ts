// Shopify's Global Catalog: live products from many independent stores.
//
// Docs read before writing this (CLAUDE.md rule 4), and tried live 2026-12-28:
//   https://shopify.dev/docs/agents/catalog/global-catalog
// `lookup_catalog` read there and tried live 2026-12-29.
//
// JSON-RPC over HTTPS, no token. Each request names a public agent profile. The
// default is Shopify's own example, which is for development: host one before
// shipping and set OPENHOUSE_AGENT_PROFILE_URL.

import type { Region } from "@openhouse/schema";
import { z } from "zod";
import { type Listing, hostOf, toListing } from "./listing.js";

const ENDPOINT = "https://catalog.shopify.com/api/ucp/mcp";
const EXAMPLE_PROFILE =
  "https://shopify.dev/ucp/agent-profiles/examples/2026-08-25/valid-with-capabilities.json";
const TIMEOUT_MS = 10_000;
const RESULTS = 10;
/** Asked to wait longer than this, we give up instead. */
const MAX_WAIT_S = 3;
export const COUNTRY: Record<Region, string> = { uk: "GB", us: "US" };

export interface CatalogQuery {
  query: string;
  region: Region;
  currency: string;
  maxPriceMinor: number | null;
}

// Pictures, videos and 3D models, mixed. Nothing here is worth losing a product over.
const Media = z
  .array(z.object({ type: z.string(), url: z.string().nullish() }))
  .nullish()
  .catch(null);
const pictureIn = (media: z.infer<typeof Media>) =>
  media?.find((m) => m.type === "image")?.url ?? null;

// Only the fields we use. Checked one variant at a time, so one odd product
// doesn't cost us the rest of the results.
const Variant = z.object({
  id: z.string(),
  title: z.string(),
  description: z.object({ plain: z.string().nullish() }).nullish(),
  url: z.string().nullish(),
  checkout_url: z.string().nullish(),
  price: z.object({ amount: z.number().int(), currency: z.string() }),
  availability: z.object({ available: z.boolean() }).nullish(),
  options: z.array(z.object({ name: z.string(), label: z.string() })).nullish(),
  media: Media,
  seller: z.object({ name: z.string(), url: z.string().nullish() }),
});

const Reply = z.object({
  error: z.object({ message: z.string() }).nullish(),
  result: z
    .object({
      isError: z.boolean().nullish(),
      structuredContent: z
        .object({
          products: z
            .array(z.object({ id: z.string(), media: Media, variants: z.array(z.unknown()) }))
            .nullish(),
        })
        .nullish(),
    })
    .nullish(),
});

export async function searchShopifyCatalog(
  q: CatalogQuery,
  post: typeof fetch = fetch,
): Promise<Listing[]> {
  const body = await ask(post, "search_catalog", {
    query: q.query,
    filters: {
      ships_to: { country: COUNTRY[q.region] },
      available: true,
      // The ceiling is applied in USD at Shopify's own rate, so ask for a
      // little more than the budget. Our code does the exact check.
      ...(q.maxPriceMinor === null ? {} : { price: { max: Math.ceil(q.maxPriceMinor * 1.1) } }),
    },
    context: { address_country: COUNTRY[q.region], currency: q.currency },
    pagination: { limit: RESULTS },
  });
  return parseCatalogReply(body, new Date().toISOString());
}

/** One exact variant, as it is now. Null if Shopify no longer lists it. */
export async function lookUpShopifyVariant(
  { id, region, currency }: { id: string; region: Region; currency: string },
  post: typeof fetch = fetch,
): Promise<Listing | null> {
  const body = await ask(post, "lookup_catalog", {
    ids: [id],
    // Include sold-out items. Left out, "sold out" would look like "never existed".
    filters: { available: false },
    context: { address_country: COUNTRY[region], currency },
  });
  // The reply may include the product's other sizes and colours.
  return (
    parseCatalogReply(body, new Date().toISOString()).find((l) => l.variant_ref === id) ?? null
  );
}

// Asks once more if we were too quick. The Guardian's lookup often lands within a
// second of Scout's last search, and that is no reason to stop a purchase.
async function ask(post: typeof fetch, tool: string, catalog: object): Promise<unknown> {
  let res = await send(post, tool, catalog);
  const wait = Number(res.headers.get("retry-after") ?? 1);
  if (res.status === 429 && wait <= MAX_WAIT_S) {
    await new Promise((r) => setTimeout(r, wait * 1000));
    res = await send(post, tool, catalog);
  }
  if (!res.ok) throw new Error(`Shopify answered ${res.status}`);
  return res.json();
}

function send(post: typeof fetch, tool: string, catalog: object): Promise<Response> {
  return post(ENDPOINT, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: tool,
        arguments: {
          meta: {
            "ucp-agent": { profile: process.env.OPENHOUSE_AGENT_PROFILE_URL || EXAMPLE_PROFILE },
          },
          catalog,
        },
      },
    }),
  });
}

export function parseCatalogReply(body: unknown, fetchedAt: string): Listing[] {
  const reply = Reply.safeParse(body);
  if (!reply.success) throw new Error("Shopify's reply was not in the expected shape");
  if (reply.data.error) throw new Error(`Shopify refused: ${reply.data.error.message}`);
  const content = reply.data.result?.structuredContent;
  if (reply.data.result?.isError || !content) throw new Error("Shopify could not run the search");

  return (content.products ?? []).flatMap((product) =>
    product.variants.flatMap((raw) => {
      const parsed = Variant.safeParse(raw);
      if (!parsed.success) return [];
      const v = parsed.data;
      // The price is for one size or colour, and the title doesn't say which.
      const options = (v.options ?? []).map((o) => `${o.name}: ${o.label}`).join(", ");
      const listing = toListing({
        source: "shopify_catalog",
        product_ref: product.id,
        variant_ref: v.id,
        title: options ? `${v.title.slice(0, 140)} (${options})` : v.title,
        description: v.description?.plain ?? "",
        category: null,
        merchant: v.seller.name,
        merchant_domain: hostOf(v.seller.url),
        price: { amount_minor: v.price.amount, currency: v.price.currency },
        availability: v.availability?.available ? "in_stock" : "out_of_stock",
        product_url: v.url ?? null,
        checkout_url: v.checkout_url ?? null,
        image_url: pictureIn(v.media) ?? pictureIn(product.media),
        fetched_at: fetchedAt,
      });
      return listing ? [listing] : [];
    }),
  );
}
