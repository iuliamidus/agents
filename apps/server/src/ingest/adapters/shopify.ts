import type { Fetcher } from "../fetcher.js";
import type { CatalogSource, RawProduct } from "../types.js";

// Shape of the public /products.json payload — only the fields we consume. This
// endpoint is designed for programmatic access (machine-published data), so we
// read it directly; we never scrape the store's rendered HTML.
interface ShopifyVariant {
  id: number;
  price: string; // decimal string, e.g. "105.00"; no currency in the payload
  available: boolean;
  sku?: string;
}
interface ShopifyProduct {
  id: number;
  title: string;
  handle: string;
  body_html?: string;
  vendor?: string;
  product_type?: string;
  tags?: string[];
  variants?: ShopifyVariant[];
  images?: { src: string }[];
}
interface ProductsPage {
  products: ShopifyProduct[];
}

const PAGE_SIZE = 250; // Shopify's max page size

// Strip HTML tags from body_html into a plain description. Not HTML *scraping* —
// this is cleaning a field the API already handed us as structured data.
function stripHtml(html: string | undefined): string {
  if (!html) return "";
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export interface ShopifyConfig {
  id: string;
  domain: string;
  currency: string;
  maxPages: number;
  rateLimitMs?: number;
}

export function shopifyAdapter(config: ShopifyConfig, fetcher: Fetcher): CatalogSource {
  async function* discover(): AsyncIterable<RawProduct> {
    for (let page = 1; page <= config.maxPages; page++) {
      const url = `https://${config.domain}/products.json?limit=${PAGE_SIZE}&page=${page}`;
      const data = await fetcher.fetchJson<ProductsPage>(url, {
        sourceId: config.id,
        rateLimitMs: config.rateLimitMs,
      });
      const products = data.products ?? [];
      if (products.length === 0) return; // reached the end of the catalog

      for (const p of products) {
        const variants = p.variants ?? [];
        if (variants.length === 0) continue;
        // Represent the product by its cheapest variant; consider it in stock if
        // any variant is available.
        const cheapest = variants.reduce((a, b) =>
          Number.parseFloat(b.price) < Number.parseFloat(a.price) ? b : a,
        );
        yield {
          nativeId: String(p.id),
          title: p.title,
          description: stripHtml(p.body_html),
          priceDecimal: cheapest.price,
          currency: null, // Shopify omits currency → source config supplies it
          category: p.product_type ?? null,
          tags: p.tags ?? [],
          imageUrl: p.images?.[0]?.src ?? null,
          available: variants.some((v) => v.available),
          availabilityText: null,
          url: `https://${config.domain}/products/${p.handle}`,
        };
      }
    }
  }

  return { id: config.id, type: "shopify", discover };
}
