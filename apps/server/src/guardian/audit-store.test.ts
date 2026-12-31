import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createGuardian } from "@openhouse/guardian";
import { type AuditRecord, Policy } from "@openhouse/schema";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { expect, it } from "vitest";
import { createInMemoryDb, migrateDb } from "../db.js";
import { auditRecords } from "../db/schema.js";
import { aListing } from "../sources/__fixtures__/listing.js";
import { sqliteAuditStore } from "./audit-store.js";
import { DEMO_POLICIES } from "./policies.js";

const refusal = (record_id: string, run_id = "r1"): AuditRecord => ({
  kind: "refusal",
  record_id,
  run_id,
  ts: "2026-12-29T10:00:00.000Z",
  requested_quote_id: "q9",
  requested_quantity: 1,
  reason: "not the quote that was decided on",
});

it("keeps records in order, and finds one run's", () => {
  const store = sqliteAuditStore(createInMemoryDb());
  for (const r of [refusal("b"), refusal("a", "r2"), refusal("c")]) store.append(r);
  expect(store.records().map((r) => r.record_id)).toEqual(["b", "a", "c"]);
  expect(store.records({ run_id: "r2" })).toEqual([refusal("a", "r2")]);
  expect(() => store.append(refusal("a"))).toThrow();
});

it("can't be edited or emptied, even by going around the store", () => {
  const db = createInMemoryDb();
  const store = sqliteAuditStore(db);
  store.append(refusal("a"));
  expect(() => db.update(auditRecords).set({ recordJson: "{}" }).run()).toThrow(/append-only/);
  expect(() => db.delete(auditRecords).run()).toThrow(/append-only/);
  expect(store.records()).toEqual([refusal("a")]);
});

it("keeps nothing from a transaction that failed", () => {
  const store = sqliteAuditStore(createInMemoryDb());
  expect(() =>
    store.transaction(() => {
      store.append(refusal("a"));
      throw new Error("stop");
    }),
  ).toThrow("stop");
  expect(store.records()).toEqual([]);
});

it("refuses to total up a history it can't fully read", () => {
  const db = createInMemoryDb();
  db.insert(auditRecords)
    .values({ recordId: "x", runId: "r1", ts: "x", kind: "refusal", recordJson: "{}" })
    .run();
  expect(() => sqliteAuditStore(db).records()).toThrow();
});

// Two connections to one file, as when the command line and the server run together.
it("lets only one of two connections spend the last of a budget", async () => {
  const dir = mkdtempSync(join(tmpdir(), "openhouse-"));
  try {
    const connect = () => new Database(join(dir, "t.db"));
    const files = [connect(), connect()];
    const dbs = files.map((f) => drizzle(f));
    migrateDb(dbs[0] as (typeof dbs)[0]);
    const quote = { quote_id: "q1", ...aListing({ minor: 4500 }) };
    const answers = await Promise.all(
      dbs.map((db) =>
        createGuardian({
          policy: { ...DEMO_POLICIES.uk, allowed_merchant_domains: ["knitwear.example"] },
          store: sqliteAuditStore(db),
          emit: async () => {},
          requote: async () => ({
            status: "fetched",
            price: quote.price,
            availability: "in_stock",
            fetched_at: new Date().toISOString(),
          }),
        }).evaluate({
          run_id: "r1",
          mode: "sandbox",
          rail: "acp",
          requested: { quote_id: "q1", quantity: 1 },
          agreed_quantity: 1,
          brief: { text: "x", budget: { amount_minor: 5000, currency: "GBP" } },
          chosen: quote,
          rationale: "",
          alternatives_rejected: [],
          store_check: "match",
          approval: null,
        }),
      ),
    );
    expect(answers.map((a) => a.decision).sort()).toEqual(["allow", "deny"]);
    for (const f of files) f.close();
  } finally {
    rmSync(dir, { recursive: true });
  }
});

// Not at the first write, when both may already have read the same budget.
it("holds other connections off from the moment a decision starts", () => {
  const dir = mkdtempSync(join(tmpdir(), "openhouse-"));
  try {
    const files = [1, 2].map(() => new Database(join(dir, "t.db"), { timeout: 1 }));
    const [a, b] = files.map((f) => sqliteAuditStore(drizzle(f)));
    expect(() => a?.transaction(() => b?.transaction(() => "got in"))).toThrow(/locked/);
    for (const f of files) f.close();
  } finally {
    rmSync(dir, { recursive: true });
  }
});

it.each(Object.entries(DEMO_POLICIES))("the %s policy is a valid one", (_, policy) => {
  expect(Policy.parse(policy)).toEqual(policy);
});
