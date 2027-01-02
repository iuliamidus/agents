import { QUOTE_DESCRIPTION_MAX, Quote } from "@openhouse/schema";
import type { z } from "zod";

// What a source reports: a quote that has not been given an id yet. The id is
// minted by the run that saw it.
export const Listing = Quote.omit({ quote_id: true });
export type Listing = z.infer<typeof Listing>;

const TITLE_MAX = 200;
/** No description needs more, and it bounds the work a hostile one can cause. */
const RAW_MAX = 20_000;

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  "#39": "'",
  nbsp: " ",
};

// Shops' descriptions often arrive with their web formatting still in, which uses up
// the excerpt and tells nobody anything.
export function plainText(raw: string): string {
  return raw
    .slice(0, RAW_MAX)
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/?[a-z][^<>]*>/gi, " ")
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (whole, name: string) => ENTITIES[name] ?? whole)
    .replace(/\s+/g, " ")
    .trim();
}

// Build a listing from third-party data, or null if it is not usable. A bad link
// or picture costs only itself; a bad price or name costs the listing.
export function toListing(raw: Listing): Listing | null {
  const link = (url: string | null) =>
    Listing.shape.product_url.safeParse(url).success ? url : null;
  const parsed = Listing.safeParse({
    ...raw,
    title: raw.title.trim().slice(0, TITLE_MAX),
    description: plainText(raw.description).slice(0, QUOTE_DESCRIPTION_MAX),
    product_url: link(raw.product_url),
    checkout_url: link(raw.checkout_url),
    image_url: link(raw.image_url),
  });
  if (!parsed.success || parsed.data.title === "" || parsed.data.price.amount_minor <= 0) {
    return null;
  }
  return parsed.data;
}

export function hostOf(url: string | null | undefined): string | null {
  return url && URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, "") : null;
}
