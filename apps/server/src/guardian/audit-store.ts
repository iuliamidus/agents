// The Guardian's records in SQLite, so spending limits survive a restart and hold
// across processes. The memory store in packages/guardian is the reference: this
// does the same three things.

import type { AuditStore } from "@openhouse/guardian";
import { AuditRecord } from "@openhouse/schema";
import { eq } from "drizzle-orm";
import type { Db } from "../db.js";
import { auditRecords } from "../db/schema.js";

export function sqliteAuditStore(db: Db): AuditStore {
  return {
    append(record) {
      db.insert(auditRecords)
        .values({
          recordId: record.record_id,
          runId: record.run_id,
          ts: record.ts,
          kind: record.kind,
          recordJson: JSON.stringify(record),
        })
        .run();
    },
    // A record that can't be read is an error, never skipped: a total worked out
    // from part of the history would be too low. So every checkout stops until
    // it is dealt with.
    records(filter) {
      return db
        .select({ json: auditRecords.recordJson })
        .from(auditRecords)
        .where(filter?.run_id ? eq(auditRecords.runId, filter.run_id) : undefined)
        .orderBy(auditRecords.seq)
        .all()
        .map((row) => AuditRecord.parse(JSON.parse(row.json)));
    },
    // "immediate" takes the write lock before reading. The default takes it at the
    // first write, by which time another process may have read the same budget.
    transaction: (fn) => db.transaction(() => fn(), { behavior: "immediate" }),
  };
}
