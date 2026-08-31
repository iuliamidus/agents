import type { Intent } from "@openhouse/schema";
import { beforeEach, describe, expect, it } from "vitest";
import { type Db, createInMemoryDb } from "../db.js";
import { products } from "../db/schema.js";
import { groupBySource, searchCatalog, toTerms } from "./search.js";

function row(over: Partial<typeof products.$inferInsert>): typeof products.$inferInsert {
  return {
    id: "src:1",
    title: "Thing",
    description: "A thing",
    merchant: "Shop",
    category: null,
    tags: "[]",
    imageUrl: null,
    availability: "in_stock",
    priceAmountMinor: 1000,
    priceCurrency: "GBP",
    provenanceSourceId: "src",
    provenanceUrl: null,
    provenanceFetchedAt: "2026-08-31T10:00:00.000Z",
    ...over,
  };
}

const intent = (over: Partial<Intent> = {}): Intent => ({
  item: "wool jumper",
  constraints: [],
  budget: null,
  preferences: [],
  ...over,
});

let db: Db;
beforeEach(() => {
  db = createInMemoryDb();
});

describe("toTerms", () => {
  it("drops stopwords and short words, and singularizes", () => {
    expect(toTerms("a gift of warm wool jumpers for me").sort()).toEqual([
      "jumper",
      "warm",
      "wool",
    ]);
  });

  it("de-duplicates across phrases", () => {
    expect(toTerms("wool jumper", "wool").sort()).toEqual(["jumper", "wool"]);
  });
});

describe("searchCatalog", () => {
  it("only returns products in the run's currency", () => {
    db.insert(products)
      .values([
        row({ id: "uk:1", title: "Wool jumper", priceCurrency: "GBP" }),
        row({ id: "us:1", title: "Wool jumper", priceCurrency: "USD" }),
      ])
      .run();

    const gbp = searchCatalog(db, intent(), "GBP");
    expect(gbp.candidates.map((c) => c.product.id)).toEqual(["uk:1"]);

    const usd = searchCatalog(db, intent(), "USD");
    expect(usd.candidates.map((c) => c.product.id)).toEqual(["us:1"]);
  });

  it("excludes out-of-stock products", () => {
    db.insert(products)
      .values([
        row({ id: "a:1", title: "Wool jumper", availability: "out_of_stock" }),
        row({ id: "b:1", title: "Wool jumper", availability: "low_stock" }),
      ])
      .run();

    expect(searchCatalog(db, intent(), "GBP").candidates.map((c) => c.product.id)).toEqual(["b:1"]);
  });

  it("ranks title matches above description matches", () => {
    db.insert(products)
      .values([
        row({ id: "desc:1", title: "Coat", description: "made of wool, like a jumper" }),
        row({ id: "title:1", title: "Wool jumper" }),
      ])
      .run();

    const result = searchCatalog(db, intent(), "GBP");
    expect(result.candidates[0]?.product.id).toBe("title:1");
  });

  it("is deterministic — the same intent gives the same order", () => {
    db.insert(products)
      .values([
        row({ id: "a:1", title: "Wool jumper", priceAmountMinor: 5000 }),
        row({ id: "b:1", title: "Wool jumper", priceAmountMinor: 3000 }),
        row({ id: "c:1", title: "Wool jumper", priceAmountMinor: 4000 }),
      ])
      .run();

    const first = searchCatalog(db, intent(), "GBP").candidates.map((c) => c.product.id);
    const second = searchCatalog(db, intent(), "GBP").candidates.map((c) => c.product.id);
    expect(first).toEqual(second);
    // Equal scores break on price, cheapest first.
    expect(first).toEqual(["b:1", "c:1", "a:1"]);
  });

  it("filters to the budget when enough candidates remain", () => {
    db.insert(products)
      .values([
        row({ id: "cheap:1", title: "Wool jumper", priceAmountMinor: 1000 }),
        row({ id: "cheap:2", title: "Wool jumper", priceAmountMinor: 2000 }),
        row({ id: "cheap:3", title: "Wool jumper", priceAmountMinor: 3000 }),
        row({ id: "dear:1", title: "Wool jumper", priceAmountMinor: 99000 }),
      ])
      .run();

    const result = searchCatalog(
      db,
      intent({ budget: { amount_minor: 5000, currency: "GBP" } }),
      "GBP",
    );
    expect(result.broadened).toBe(false);
    expect(result.candidates.map((c) => c.product.id)).not.toContain("dear:1");
  });

  // Returning nothing teaches the Analyst nothing. Returning over-budget items
  // and flagging the broadening lets it reject them on price *with a reason*,
  // which is the better audit record.
  it("broadens past the budget rather than returning an empty shortlist", () => {
    db.insert(products)
      .values([
        row({ id: "dear:1", title: "Wool jumper", priceAmountMinor: 90000 }),
        row({ id: "dear:2", title: "Wool jumper", priceAmountMinor: 95000 }),
      ])
      .run();

    const result = searchCatalog(
      db,
      intent({ budget: { amount_minor: 1000, currency: "GBP" } }),
      "GBP",
    );
    expect(result.broadened).toBe(true);
    expect(result.candidates).toHaveLength(2);
  });

  it("does not broaden when the budget matched nothing and nothing matched at all", () => {
    const result = searchCatalog(
      db,
      intent({ budget: { amount_minor: 1000, currency: "GBP" } }),
      "GBP",
    );
    expect(result.candidates).toHaveLength(0);
    expect(result.broadened).toBe(false);
  });

  it("reports the terms it searched on, for scout.source_queried", () => {
    expect(searchCatalog(db, intent(), "GBP").terms.sort()).toEqual(["jumper", "wool"]);
  });
});

describe("groupBySource", () => {
  it("groups candidates by their provenance source", () => {
    db.insert(products)
      .values([
        row({ id: "x:1", title: "Wool jumper", provenanceSourceId: "shop-x" }),
        row({ id: "x:2", title: "Wool jumper", provenanceSourceId: "shop-x" }),
        row({ id: "y:1", title: "Wool jumper", provenanceSourceId: "shop-y" }),
      ])
      .run();

    const grouped = groupBySource(searchCatalog(db, intent(), "GBP").candidates);
    expect(grouped.get("shop-x")).toHaveLength(2);
    expect(grouped.get("shop-y")).toHaveLength(1);
  });
});
