import type { FreshPrice, Quote, Region } from "@openhouse/schema";
import type { Listing } from "./listing.js";
import { listingsFromPage } from "./product-page.js";
import { createWeb } from "./public-web.js";
import { sameOnPage, toFreshPrice } from "./requote.js";
import {
  type CatalogQuery,
  type ShopAnswer,
  askShopifyShop,
  lookUpShopifyVariant,
  searchShopifyCatalog,
} from "./shopify-catalog.js";

export type { Listing } from "./listing.js";
export { COUNTRY } from "./shopify-catalog.js";
export type { CatalogQuery } from "./shopify-catalog.js";

// Where Scout can look. The same kind of seam as PaymentHandler and LlmClient:
// tests pass recorded listings, so none of them touches the network.
export interface LiveSources {
  searchCatalog(q: CatalogQuery): Promise<Listing[]>;
  readPage(url: string): Promise<Listing[]>;
  /** What the shop itself says about a quote. Null when it has nobody to ask. */
  askShop(quote: Quote, region: Region): Promise<ShopAnswer | null>;
  /** The same item's price now, from the source it was first quoted by. */
  requote(quote: Quote, region: Region): Promise<FreshPrice>;
}

export function liveSources(): LiveSources {
  const { getPage, postJson } = createWeb();
  const readPage = async (url: string) => {
    const page = await getPage(url);
    return listingsFromPage(page.text, page.url, new Date().toISOString());
  };
  return {
    searchCatalog: (q) => searchShopifyCatalog(q),
    readPage,
    async askShop({ source, variant_ref, product_url }, region) {
      if (source !== "shopify_catalog" || !variant_ref || !product_url) return null;
      return askShopifyShop({ url: product_url, id: variant_ref, region }, postJson);
    },
    async requote(quote, region) {
      if (quote.source === "web") {
        return toFreshPrice(sameOnPage(quote, await readPage(quote.product_ref)));
      }
      if (!quote.variant_ref) return toFreshPrice(null);
      const { currency } = quote.price;
      return toFreshPrice(await lookUpShopifyVariant({ id: quote.variant_ref, region, currency }));
    },
  };
}
