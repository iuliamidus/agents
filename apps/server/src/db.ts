import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";

function resolveDbPath(): string {
  const url = process.env.DATABASE_URL ?? "file:./data/openhouse.db";
  return url.replace(/^file:/, "");
}

// Where drizzle-kit writes generated migrations. This file is src/db.ts, so the
// folder is one level up at drizzle/migrations.
const MIGRATIONS_DIR = fileURLToPath(new URL("../drizzle/migrations", import.meta.url));

export function createDb() {
  const path = resolveDbPath();
  mkdirSync(dirname(path), { recursive: true });
  const sqlite = new Database(path);
  sqlite.pragma("journal_mode = WAL");
  return drizzle(sqlite);
}

// Apply all generated migrations to a db. Called by the migrate script and by the
// in-memory test factory so tests run against the real schema.
export function migrateDb(db: Db): void {
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
}

// A fresh in-memory database with migrations applied — used by tests so each run
// is isolated and needs no files or cleanup.
export function createInMemoryDb(): Db {
  const db = drizzle(new Database(":memory:"));
  migrateDb(db);
  return db;
}

export type Db = ReturnType<typeof createDb>;
