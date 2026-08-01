import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

// The catalog. One row per normalized @openhouse/schema Product. Nested value
// objects (price, provenance) are flattened into columns so Scout can filter by
// merchant/category/price directly; tags are stored as a JSON string.
export const products = sqliteTable("products", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  description: text("description").notNull(),
  merchant: text("merchant").notNull(),
  category: text("category"),
  tags: text("tags").notNull(), // JSON string: string[]
  imageUrl: text("image_url"),
  availability: text("availability").notNull(),
  priceAmountMinor: integer("price_amount_minor").notNull(),
  priceCurrency: text("price_currency").notNull(),
  provenanceSourceId: text("provenance_source_id").notNull(),
  provenanceUrl: text("provenance_url"),
  provenanceFetchedAt: text("provenance_fetched_at").notNull(),
});

// ACP checkout sessions. The full CheckoutSession wire object is rich and nested,
// so we persist it as JSON in `sessionJson` and index only what we query on
// (id, status). `orderJson` is filled in when the session is completed.
export const checkoutSessions = sqliteTable("checkout_sessions", {
  id: text("id").primaryKey(),
  status: text("status").notNull(),
  currency: text("currency").notNull(),
  sessionJson: text("session_json").notNull(), // JSON string: CheckoutSession
  orderJson: text("order_json"), // JSON string: Order (set on complete)
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  expiresAt: text("expires_at").notNull(),
});

export type ProductRow = typeof products.$inferSelect;
export type CheckoutSessionRow = typeof checkoutSessions.$inferSelect;
