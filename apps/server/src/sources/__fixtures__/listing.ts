import type { Listing } from "../listing.js";

export function aListing(
  over: Partial<Listing> & { minor?: number; currency?: string } = {},
): Listing {
  const { minor = 4500, currency = "GBP", ...rest } = over;
  return {
    source: "shopify_catalog",
    product_ref: "gid://shopify/p/test",
    variant_ref: null,
    title: "Wool jumper",
    description: "A warm wool jumper.",
    category: null,
    merchant: "Test Knitwear",
    merchant_domain: "knitwear.example",
    price: { amount_minor: minor, currency },
    availability: "in_stock",
    product_url: "https://knitwear.example/p/jumper",
    checkout_url: "https://knitwear.example/buy/1:1",
    image_url: null,
    ships_from_home: null,
    condition: null,
    fetched_at: "2026-12-28T10:00:00.000Z",
    ...rest,
  };
}
