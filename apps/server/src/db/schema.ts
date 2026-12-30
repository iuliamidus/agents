import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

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

// One agent run. `brief` is the human's verbatim instruction — the provenance
// root of the whole audit trail, so it is stored exactly as typed, never
// normalized. `intent` is the parsed structured form (null until brief.parsed).
export const runs = sqliteTable("runs", {
  id: text("id").primaryKey(),
  brief: text("brief").notNull(),
  status: text("status").notNull(), // running | waiting | completed | blocked | failed
  intentJson: text("intent_json"), // JSON string: Intent
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

// The event log: append-only, no updates, no deletes (CLAUDE.md conventions).
// This is the product's evidence, distinct from Langfuse traces. `payload` holds
// the per-type body; the envelope fields are columns so a run's stream can be
// ordered and filtered without parsing JSON.
//
// (runId, seq) is unique: seq is a per-run ordinal, so any consumer can order a
// run's stream without trusting timestamps. The DB enforces it rather than
// hoping the emitter is correct.
export const events = sqliteTable(
  "events",
  {
    id: text("id").primaryKey(),
    runId: text("run_id").notNull(),
    seq: integer("seq").notNull(),
    ts: text("ts").notNull(),
    actor: text("actor").notNull(),
    type: text("type").notNull(),
    payloadJson: text("payload_json").notNull(), // JSON string: per-type payload
  },
  (t) => ({
    runSeqUnique: uniqueIndex("events_run_seq_unique").on(t.runId, t.seq),
  }),
);

// The Guardian's records: append-only, and what every spending total is worked out
// from. Two triggers in the migration make SQLite itself refuse an update or a
// delete, so "append-only" doesn't rest on our code behaving. Drizzle can't
// describe triggers: they live only in 0003.
export const auditRecords = sqliteTable(
  "audit_records",
  {
    seq: integer("seq").primaryKey({ autoIncrement: true }),
    recordId: text("record_id").notNull().unique(),
    runId: text("run_id").notNull(),
    ts: text("ts").notNull(),
    kind: text("kind").notNull(), // evaluation | refusal | redemption | settlement
    recordJson: text("record_json").notNull(), // JSON string: AuditRecord
  },
  (t) => ({ byRun: index("audit_records_run").on(t.runId) }),
);

export type CheckoutSessionRow = typeof checkoutSessions.$inferSelect;
export type RunRow = typeof runs.$inferSelect;
export type EventRow = typeof events.$inferSelect;
