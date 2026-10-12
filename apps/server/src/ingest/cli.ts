// Node version gate. Must precede every other import: better-sqlite3 fails at
// import time on the wrong Node ABI, with a message that does not name the fix.
import "../preflight.js";

// Tracing setup must come first: OpenTelemetry has to install its global
// provider before any traced code is imported, or spans are silently dropped.
import { flushTracing, shutdownTracing, tracingEnabled } from "../observability/instrumentation.js";

import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { propagateAttributes } from "@langfuse/tracing";
import { createDb } from "../db.js";
import { createFetcher } from "./fetcher.js";
import { runIngest } from "./pipeline.js";
import { loadSources } from "./sources.js";

// CLI entry: `pnpm --filter @openhouse/server ingest [path/to/sources.yaml]`.
// Loads sources, ingests every one into the catalog, and prints a per-source
// summary. Raw responses are cached under data/cache so re-runs are cheap.
async function main(): Promise<void> {
  const sourcesPath =
    process.argv[2] ?? fileURLToPath(new URL("../../sources.yaml", import.meta.url));
  const { sources } = loadSources(sourcesPath);
  const db = createDb();
  const fetcher = createFetcher({ cacheDir: "data/cache" });

  console.log(`ingesting ${sources.length} source(s) from ${sourcesPath}`);
  // Tracing being off is a legitimate state, not an error — but silence about
  // it is how you spend an afternoon wondering where your traces went.
  console.log(
    tracingEnabled
      ? "tracing: on (Langfuse)\n"
      : "tracing: off (set LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY in .env)\n",
  );

  // Trace-level attributes. `tags` are the business dimensions we would filter
  // a dashboard by; the run is not tied to a user or a conversation, so no
  // userId or sessionId here — W3's agent runs will set both.
  const summaries = await propagateAttributes(
    {
      traceName: "ingest-catalog",
      tags: ["ingestion", "catalog"],
      // Propagated metadata is string-valued only (values are dropped with a
      // warning otherwise) — the numeric totals live on the span output instead.
      // Basename, not the absolute path: which config was used is the useful
      // fact; /Users/<name>/... is developer PII shipped to a SaaS, for the
      // same reason the host resource detectors are disabled.
      metadata: {
        sources_file: basename(sourcesPath),
        source_count: String(sources.length),
      },
    },
    () => runIngest(db, sources, fetcher),
  );

  let totalAdded = 0;
  let totalUpdated = 0;
  for (const s of summaries) {
    totalAdded += s.added;
    totalUpdated += s.updated;
    const errs = s.errors.length ? ` | errors: ${s.errors.join("; ")}` : "";
    console.log(
      `  ${s.sourceId}: +${s.added} added, ${s.updated} updated, ${s.skipped} skipped${errs}`,
    );
  }
  console.log(
    `\ndone: ${totalAdded} added, ${totalUpdated} updated across ${summaries.length} source(s)`,
  );
}

// Flush on both paths: a short-lived process that exits without flushing loses
// the tail of the run, which is usually the part you wanted to look at.
main()
  .then(async () => {
    await flushTracing();
    await shutdownTracing();
  })
  .catch(async (err) => {
    console.error(err instanceof Error ? err.message : err);
    await flushTracing();
    await shutdownTracing();
    process.exit(1);
  });
