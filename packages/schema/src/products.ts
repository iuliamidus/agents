import { z } from "zod";
import { Money, Provenance } from "./primitives.js";

// The canonical catalog item. Ingestion (W2) normalizes every source — JSON-LD
// pages, Shopify products.json, static files — into exactly this shape, and the
// ACP merchant endpoints build checkout line items from it. SCHEMA-FIRST: this
// is the one definition of a product; nothing downstream redefines it.

// A coarse availability signal. This is the subset of ACP's availability_status
// we actually model; richer states (backorder, pre_order) are a deliberate omission.
export const Availability = z.enum(["in_stock", "low_stock", "out_of_stock"]);
export type Availability = z.infer<typeof Availability>;

export const Product = z.object({
  // Stable id we assign at ingestion time (source-scoped), used everywhere as the
  // product's primary key — Scout candidates, checkout line items, audit records.
  id: z.string(),
  title: z.string(),
  description: z.string(),
  price: Money,
  merchant: z.string(),
  category: z.string().nullable(),
  tags: z.array(z.string()),
  image_url: z.string().url().nullable(),
  availability: Availability,
  // Where this product came from — required so no item can exist without a
  // traceable origin (source, url, fetched_at).
  provenance: Provenance,
});
export type Product = z.infer<typeof Product>;
