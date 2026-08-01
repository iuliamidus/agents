import { createDb } from "../db.js";
import { products } from "./schema.js";
import { seedProducts } from "./seed-data.js";

// Idempotent catalog seed. Run with `pnpm db:seed` after `pnpm db:migrate` so the
// ACP endpoints have stock to sell before ingestion (W2 session 2) is built.
const db = createDb();
for (const product of seedProducts) {
  db.insert(products).values(product).onConflictDoNothing().run();
}
console.log(`seeded ${seedProducts.length} products`);
