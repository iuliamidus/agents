import { fileURLToPath } from "node:url";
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

  console.log(`ingesting ${sources.length} source(s) from ${sourcesPath}\n`);
  const summaries = await runIngest(db, sources, fetcher);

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

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
