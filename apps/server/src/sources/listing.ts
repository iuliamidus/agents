import { QUOTE_DESCRIPTION_MAX, Quote } from "@openhouse/schema";
import type { z } from "zod";

// What a source reports: a quote that has not been given an id yet. The id is
// minted by the run that saw it.
export const Listing = Quote.omit({ quote_id: true });
export type Listing = z.infer<typeof Listing>;

const TITLE_MAX = 200;

// Build a listing from third-party data, or null if it is not usable. A bad link
// or picture costs only itself; a bad price or name costs the listing.
export function toListing(raw: Listing): Listing | null {
  const link = (url: string | null) =>
    Listing.shape.product_url.safeParse(url).success ? url : null;
  const parsed = Listing.safeParse({
    ...raw,
    title: raw.title.trim().slice(0, TITLE_MAX),
    description: raw.description.trim().slice(0, QUOTE_DESCRIPTION_MAX),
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
