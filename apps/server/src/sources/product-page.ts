// Reading a price off a product page, from the schema.org JSON-LD the shop
// publishes for machines. The rendered HTML is never read (CLAUDE.md rule 6).
//
// The rule throughout: a price must belong to something you can buy. When a page
// gives a range, or several prices without saying what each is for, there is no
// honest single price, so nothing is reported.

import type { Availability, Condition } from "@openhouse/schema";
import { type Listing, hostOf, toListing } from "./listing.js";

const LD_JSON_RE = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
const MAX_LISTINGS = 8;

type Node = Record<string, unknown>;

const isNode = (v: unknown): v is Node => typeof v === "object" && v !== null && !Array.isArray(v);
const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : v == null ? [] : [v]);
const text = (v: unknown): string | null =>
  typeof v === "string" && v.trim() !== "" ? v.trim() : typeof v === "number" ? String(v) : null;
// "Product", "https://schema.org/Product", or a list of types.
const isType = (node: Node, type: string) =>
  asList(node["@type"]).some((t) => typeof t === "string" && t.split("/").pop() === type);

// Every node a page publishes: a block may hold one, a list, or an `@graph`.
export function ldNodes(html: string): Node[] {
  const flatten = (v: unknown): Node[] => {
    if (Array.isArray(v)) return v.flatMap(flatten);
    if (!isNode(v)) return [];
    return Array.isArray(v["@graph"]) ? v["@graph"].flatMap(flatten) : [v];
  };
  return [...html.matchAll(LD_JSON_RE)].flatMap((m) => {
    try {
      return flatten(JSON.parse(m[1] ?? ""));
    } catch {
      return []; // one malformed block doesn't spoil the others
    }
  });
}

// Digits, optionally with thousands commas and a decimal point. Anything else,
// such as "12,99" or "from £10", is refused rather than guessed at.
export function parsePriceMinor(value: unknown): number | null {
  const s = text(value);
  if (!s || !/^(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/.test(s)) return null;
  return Math.round(Number(s.replaceAll(",", "")) * 100);
}

function availabilityOf(value: unknown): Availability {
  const word = (text(value) ?? "").split("/").pop()?.toLowerCase();
  if (word === "limitedavailability" || word === "lowstock") return "low_stock";
  if (word === "instock" || word === "onlineonly") return "in_stock";
  return "out_of_stock"; // unstated counts as unavailable: we won't promise it
}

// A shop may say it of the product or of the offer. Refurbished counts as
// second-hand: someone has owned it. Damaged could be either, so it says nothing.
function conditionOf(value: unknown): Condition | null {
  const word = (text(value) ?? "").split("/").pop()?.toLowerCase();
  if (word === "newcondition") return "new";
  if (word === "usedcondition" || word === "refurbishedcondition") return "secondhand";
  return null;
}

// Published as a link, an ImageObject, or a list of either.
function pictureOf(product: Node, pageUrl: string): string | null {
  const [first] = asList(product.image);
  const url = isNode(first) ? text(first.url ?? first.contentUrl) : text(first);
  return url && URL.canParse(url, pageUrl) ? new URL(url, pageUrl).href : null;
}

interface Offer {
  minor: number;
  currency: string;
  availability: Availability;
  condition: Condition | null;
  label: string | null;
  sku: string | null;
  url: string | null;
}

function offersOf(product: Node): Offer[] {
  return asList(product.offers).flatMap((raw) => {
    if (!isNode(raw)) return [];
    if (isType(raw, "AggregateOffer")) {
      if (raw.offers) return offersOf({ ...product, offers: raw.offers });
      if (parsePriceMinor(raw.lowPrice) !== parsePriceMinor(raw.highPrice)) return []; // a range
    }
    const specs = asList(raw.priceSpecification).filter(isNode);
    const spec = specs.length === 1 ? specs[0] : undefined;
    const minor = parsePriceMinor(raw.price ?? raw.lowPrice ?? spec?.price);
    const currency = text(raw.priceCurrency ?? spec?.priceCurrency);
    if (minor === null || !currency) return []; // a guessed currency is a guessed price
    return [
      {
        minor,
        currency: currency.toUpperCase(),
        availability: availabilityOf(raw.availability),
        condition: conditionOf(raw.itemCondition ?? product.itemCondition),
        label: text(raw.name),
        sku: text(raw.sku) ?? text(product.sku),
        url: text(raw.url),
      },
    ];
  });
}

const variantIn = (url: string | null, base: string) =>
  url && URL.canParse(url, base) ? new URL(url, base).searchParams.get("variant") : null;

// Which of a product's offers can be told apart well enough to quote.
function distinctOffers<O extends Offer>(offers: O[], pageUrl: string): O[] {
  // The link was to one variant, so only that one will do.
  const wanted = variantIn(pageUrl, pageUrl);
  const linked = wanted ? offers.filter((o) => variantIn(o.url, pageUrl) === wanted) : [];
  const usable = linked.length > 0 ? linked : offers;

  const first = usable[0];
  if (!first) return [];
  if (usable.length === 1) return [first];
  if (usable.every((o) => o.minor === first.minor && o.currency === first.currency)) {
    // One price whatever you pick, so it is one listing with no variant.
    const buyable = usable.find((o) => o.availability !== "out_of_stock") ?? first;
    return [{ ...buyable, sku: null, label: null }];
  }
  return usable.flatMap((o) => {
    const label = o.label ?? o.sku;
    return label ? [{ ...o, label }] : [];
  });
}

export function listingsFromPage(html: string, pageUrl: string, fetchedAt: string): Listing[] {
  const host = hostOf(pageUrl);
  if (!host) return [];

  const listings = ldNodes(html).flatMap((node) => {
    // A ProductGroup lists its sizes and colours as products of their own.
    const products = isType(node, "ProductGroup")
      ? asList(node.hasVariant)
          .filter(isNode)
          .map((v): Node => ({ description: node.description, category: node.category, ...v }))
      : isType(node, "Product")
        ? [node]
        : [];
    const offers = products.flatMap((product) =>
      offersOf(product).map((offer) => ({ ...offer, product })),
    );
    // Choose among all of a group's variants together, not one by one.
    return distinctOffers(offers, pageUrl).flatMap((offer) => {
      const { product } = offer;
      const title = text(product.name) ?? "";
      const listing = toListing({
        source: "web",
        product_ref: pageUrl,
        variant_ref: offer.sku,
        title:
          title && offer.label && !title.includes(offer.label)
            ? `${title.slice(0, 140)} (${offer.label})`
            : title,
        description: text(product.description) ?? "",
        category: text(product.category),
        // The address, not a trading name we would have to guess.
        merchant: host,
        merchant_domain: host,
        price: { amount_minor: offer.minor, currency: offer.currency },
        availability: offer.availability,
        product_url: pageUrl,
        checkout_url: null,
        image_url: pictureOf(product, pageUrl),
        condition: offer.condition,
        ships_from_home: null,
        fetched_at: fetchedAt,
      });
      return listing ? [listing] : [];
    });
  });
  return listings.slice(0, MAX_LISTINGS);
}
