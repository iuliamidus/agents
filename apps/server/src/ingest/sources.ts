import { readFileSync } from "node:fs";
import { load as loadYaml } from "js-yaml";
import { type SourcesFile, SourcesFile as SourcesFileSchema } from "./types.js";

// Read, parse, and validate sources.yaml. Returns the typed source list or throws
// with a legible message — this runs at CLI startup, an app edge, so throwing is
// the right call (typed results are for the library internals).
export function loadSources(path: string): SourcesFile {
  const text = readFileSync(path, "utf8");
  const raw = loadYaml(text); // unknown; validated below
  const parsed = SourcesFileSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`invalid ${path}:\n${parsed.error.message}`);
  }
  // Source ids are used as the product-id namespace, so they must be unique.
  const ids = parsed.data.sources.map((s) => s.id);
  const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (dupes.length > 0) {
    throw new Error(`duplicate source id(s) in ${path}: ${[...new Set(dupes)].join(", ")}`);
  }
  return parsed.data;
}
