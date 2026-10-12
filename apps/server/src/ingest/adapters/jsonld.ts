import type { Fetcher } from "../fetcher.js";
import type { CatalogSource, RawProduct } from "../types.js";

// Extract schema.org Product data from the <script type="application/ld+json">
// blocks a page publishes. This reads ONLY that structured-data block — never the
// human-facing HTML — which is exactly the machine-published data our rules allow.

const LD_JSON_RE = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;

// biome-ignore lint/suspicious/noExplicitAny: JSON-LD is free-form; we probe it defensively.
type Node = Record<string, any>;

function extractBlocks(html: string): Node[] {
  const nodes: Node[] = [];
  for (const match of html.matchAll(LD_JSON_RE)) {
    const body = match[1]?.trim();
    if (!body) continue;
    try {
      nodes.push(JSON.parse(body) as Node);
    } catch {
      // A malformed block is skipped, not fatal — other blocks may still parse.
    }
  }
  return nodes;
}

// Flatten a parsed block into candidate nodes: a block may be a single node, an
// array of nodes, or an object wrapping an `@graph` array.
function flatten(node: Node): Node[] {
  if (Array.isArray(node)) return node.flatMap(flatten);
  if (Array.isArray(node["@graph"])) return node["@graph"].flatMap(flatten);
  return [node];
}

function isProduct(node: Node): boolean {
  const t = node["@type"];
  return Array.isArray(t) ? t.includes("Product") : t === "Product";
}

function firstImageUrl(image: unknown): string | null {
  if (typeof image === "string") return image;
  if (Array.isArray(image)) return firstImageUrl(image[0]);
  if (image && typeof image === "object") {
    const url = (image as Node).url;
    return typeof url === "string" ? url : null;
  }
  return null;
}

// Pull a usable { priceDecimal, currency, availability } out of an offers value,
// which may be a single Offer, an array of Offers, or an AggregateOffer.
function readOffer(offers: unknown): {
  priceDecimal: string;
  currency: string | null;
  availabilityText: string | null;
} | null {
  if (!offers) return null;
  const list = Array.isArray(offers) ? offers : [offers];
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const offer = raw as Node;
    // AggregateOffer exposes lowPrice/highPrice instead of price.
    const price = offer.price ?? offer.lowPrice;
    if (price === undefined || price === null) continue;
    return {
      priceDecimal: String(price),
      currency: typeof offer.priceCurrency === "string" ? offer.priceCurrency : null,
      availabilityText: typeof offer.availability === "string" ? offer.availability : null,
    };
  }
  return null;
}

export interface JsonLdConfig {
  id: string;
  urls: string[];
  currency: string;
  rateLimitMs?: number;
}

// Extract every schema.org Product on one page. Shared by the declared-URL
// adapter below and by open-web discovery, which fetches pages it found itself
// and runs exactly this extractor over them — the trust boundary differs, the
// parsing does not.
//
// Only `application/ld+json` is read. Never the rendered HTML (CLAUDE.md rule 6).
export function productsFromJsonLd(html: string, pageUrl: string): RawProduct[] {
  const out: RawProduct[] = [];
  for (const node of extractBlocks(html).flatMap(flatten).filter(isProduct)) {
    const offer = readOffer(node.offers);
    if (!offer) continue; // no price → nothing to sell
    const sku = typeof node.sku === "string" ? node.sku : null;
    const name = typeof node.name === "string" ? node.name : "";
    out.push({
      nativeId: sku ?? new URL(pageUrl).pathname,
      title: name,
      description: typeof node.description === "string" ? node.description : "",
      priceDecimal: offer.priceDecimal,
      currency: offer.currency,
      category: typeof node.category === "string" ? node.category : null,
      tags: [],
      imageUrl: firstImageUrl(node.image),
      available: null,
      availabilityText: offer.availabilityText,
      url: pageUrl,
    });
  }
  return out;
}

export function jsonLdAdapter(config: JsonLdConfig, fetcher: Fetcher): CatalogSource {
  async function* discover(): AsyncIterable<RawProduct> {
    for (const pageUrl of config.urls) {
      const html = await fetcher.fetchText(pageUrl, {
        sourceId: config.id,
        rateLimitMs: config.rateLimitMs,
      });
      yield* productsFromJsonLd(html, pageUrl);
    }
  }

  return { id: config.id, type: "jsonld", discover };
}
