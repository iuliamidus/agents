import type { Listing } from "./listing.js";
import { listingsFromPage } from "./product-page.js";
import { createPageGetter } from "./public-web.js";
import { type CatalogQuery, searchShopifyCatalog } from "./shopify-catalog.js";

export type { Listing } from "./listing.js";
export { COUNTRY } from "./shopify-catalog.js";
export type { CatalogQuery } from "./shopify-catalog.js";

// Where Scout can look. The same kind of seam as PaymentHandler and LlmClient:
// tests pass recorded listings, so none of them touches the network.
export interface LiveSources {
  searchCatalog(q: CatalogQuery): Promise<Listing[]>;
  readPage(url: string): Promise<Listing[]>;
}

export function liveSources(): LiveSources {
  const getPage = createPageGetter();
  return {
    searchCatalog: (q) => searchShopifyCatalog(q),
    async readPage(url) {
      const page = await getPage(url);
      return listingsFromPage(page.text, page.url, new Date().toISOString());
    },
  };
}
