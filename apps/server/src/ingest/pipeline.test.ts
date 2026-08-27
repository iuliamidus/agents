import { beforeEach, describe, expect, it } from "vitest";
import { type Db, createInMemoryDb } from "../db.js";
import { products } from "../db/schema.js";
import { fixtureFetcher, readFixture } from "./__fixtures__/fetcher.js";
import { runIngest } from "./pipeline.js";
import type { SourceConfig } from "./types.js";

const productsJson = readFixture("shopify-products.json");
const shopifySource: SourceConfig = {
  type: "shopify",
  id: "allbirds",
  merchant: "Allbirds",
  currency: "USD",
  domain: "www.allbirds.com",
  max_pages: 1,
};

function fetcher() {
  return fixtureFetcher({
    "https://www.allbirds.com/products.json?limit=250&page=1": productsJson,
  });
}

let db: Db;
beforeEach(() => {
  db = createInMemoryDb();
});

describe("runIngest", () => {
  it("upserts normalized products into the catalog", async () => {
    const [summary] = await runIngest(db, [shopifySource], fetcher());
    expect(summary).toMatchObject({ sourceId: "allbirds", added: 2, updated: 0, skipped: 0 });

    const rows = db.select().from(products).all();
    expect(rows).toHaveLength(2);
    const runner = rows.find((r) => r.id === "allbirds:111");
    expect(runner?.merchant).toBe("Allbirds");
    expect(runner?.priceAmountMinor).toBe(9850);
    expect(runner?.priceCurrency).toBe("USD");
    expect(runner?.provenanceSourceId).toBe("allbirds");
  });

  it("is idempotent: re-running updates in place, no duplicates", async () => {
    await runIngest(db, [shopifySource], fetcher());
    const [second] = await runIngest(db, [shopifySource], fetcher());

    expect(second).toMatchObject({ added: 0, updated: 2 });
    expect(db.select().from(products).all()).toHaveLength(2);
  });

  it("skips malformed items without aborting the source", async () => {
    // A product whose only variant has an unparseable price → skipped, not fatal.
    const badJson = JSON.stringify({
      products: [
        {
          id: 1,
          title: "Good",
          handle: "good",
          variants: [{ id: 1, price: "10.00", available: true }],
        },
        {
          id: 2,
          title: "Bad",
          handle: "bad",
          variants: [{ id: 2, price: "free", available: true }],
        },
      ],
    });
    const f = fixtureFetcher({
      "https://www.allbirds.com/products.json?limit=250&page=1": badJson,
    });
    const [summary] = await runIngest(db, [shopifySource], f);
    expect(summary).toMatchObject({ added: 1, skipped: 1, errors: [] });
    expect(db.select().from(products).all()).toHaveLength(1);
  });
});
