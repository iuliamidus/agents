import type { ProductRow } from "./schema.js";

// A tiny hand-written catalog so the ACP endpoints have real stock to sell before
// ingestion (W2 session 2) exists. Prices are in minor units (pence). One item is
// deliberately out of stock to exercise the not_ready_for_payment path.
export const seedProducts: ProductRow[] = [
  {
    id: "demo-kettle",
    title: "Stovetop Whistling Kettle",
    description: "2L stainless steel kettle with a fast-boil base.",
    merchant: "Open House Demo Store",
    category: "kitchen",
    tags: JSON.stringify(["kettle", "kitchen", "stainless-steel"]),
    imageUrl: null,
    availability: "in_stock",
    priceAmountMinor: 3499,
    priceCurrency: "GBP",
    provenanceSourceId: "seed",
    provenanceUrl: null,
    provenanceFetchedAt: "2026-08-01T00:00:00.000Z",
  },
  {
    id: "demo-mug",
    title: "Stoneware Mug (350ml)",
    description: "Hand-glazed stoneware mug, dishwasher safe.",
    merchant: "Open House Demo Store",
    category: "kitchen",
    tags: JSON.stringify(["mug", "kitchen", "stoneware"]),
    imageUrl: null,
    availability: "in_stock",
    priceAmountMinor: 1200,
    priceCurrency: "GBP",
    provenanceSourceId: "seed",
    provenanceUrl: null,
    provenanceFetchedAt: "2026-08-01T00:00:00.000Z",
  },
  {
    id: "demo-teapot",
    title: "Cast Iron Teapot (800ml)",
    description: "Enamel-lined cast iron teapot with infuser.",
    merchant: "Open House Demo Store",
    category: "kitchen",
    tags: JSON.stringify(["teapot", "kitchen", "cast-iron"]),
    imageUrl: null,
    availability: "out_of_stock",
    priceAmountMinor: 4999,
    priceCurrency: "GBP",
    provenanceSourceId: "seed",
    provenanceUrl: null,
    provenanceFetchedAt: "2026-08-01T00:00:00.000Z",
  },
];
