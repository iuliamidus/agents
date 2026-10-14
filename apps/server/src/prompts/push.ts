// Push the committed prompts into Langfuse.
//
//   pnpm --filter @openhouse/server prompts:push            # all prompts
//   pnpm --filter @openhouse/server prompts:push analyst    # just one
//
// The repo is the baseline; Langfuse is where prompts are then edited, versioned
// and labelled without a deploy. Pushing creates a *new version* rather than
// overwriting — Langfuse keeps the history, so an edit made in the UI is never
// destroyed by a later push, it is superseded and remains rollback-able.
//
// Run this when a prompt in definitions.ts changes. If you tuned a prompt in the
// Langfuse UI and liked it, copy it back into definitions.ts — otherwise the
// committed fallback drifts behind the version actually serving traffic, and the
// day Langfuse is unreachable you quietly get the old behaviour.

import { LangfuseClient } from "@langfuse/client";
import { PROMPTS, type PromptKey } from "./definitions.js";

function assertVariablesDeclared(): void {
  const problems: string[] = [];
  for (const def of Object.values(PROMPTS)) {
    const used = new Set([...def.prompt.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1] as string));
    const declared = new Set(def.variables);
    for (const v of used) {
      if (!declared.has(v)) problems.push(`${def.name}: uses {{${v}}} but does not declare it`);
    }
    for (const v of declared) {
      if (!used.has(v)) problems.push(`${def.name}: declares ${v} but never uses it`);
    }
  }
  if (problems.length > 0) {
    // A prompt whose variables do not line up compiles to a template with a
    // literal {{placeholder}} in it, which the model will faithfully treat as
    // text. Cheaper to catch here than to read in a trace later.
    console.error(`prompt variable mismatch:\n  ${problems.join("\n  ")}`);
    process.exit(1);
  }
}

async function main(): Promise<void> {
  if (!process.env.LANGFUSE_PUBLIC_KEY || !process.env.LANGFUSE_SECRET_KEY) {
    console.error(
      "LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY must be set in .env to push prompts.",
    );
    process.exit(1);
  }

  assertVariablesDeclared();

  // Optional keys (`prompts:push analyst`) push only those prompts, so an edit
  // to one does not mint identical new versions of the others.
  const all = Object.keys(PROMPTS) as PromptKey[];
  const wanted = process.argv.slice(2);
  const unknown = wanted.filter((k) => !all.includes(k as PromptKey));
  if (unknown.length > 0) {
    console.error(`unknown prompt key(s): ${unknown.join(", ")} — expected: ${all.join(", ")}`);
    process.exit(1);
  }
  const keys = wanted.length > 0 ? (wanted as PromptKey[]) : all;

  const langfuse = new LangfuseClient();
  for (const key of keys) {
    const def = PROMPTS[key];
    const created = await langfuse.prompt.create({
      name: def.name,
      type: def.type,
      prompt: def.prompt,
      labels: def.labels,
    });
    console.log(`pushed ${def.name} → v${created.version} [${def.labels.join(", ")}]`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
