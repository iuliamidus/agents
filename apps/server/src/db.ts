import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";

function resolveDbPath(): string {
  const url = process.env.DATABASE_URL ?? "file:./data/openhouse.db";
  return url.replace(/^file:/, "");
}

export function createDb() {
  const path = resolveDbPath();
  mkdirSync(dirname(path), { recursive: true });
  const sqlite = new Database(path);
  sqlite.pragma("journal_mode = WAL");
  return drizzle(sqlite);
}

export type Db = ReturnType<typeof createDb>;
