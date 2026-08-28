// Langfuse tracing setup. Docs read before writing this (CLAUDE.md rule 4):
//   https://langfuse.com/docs/observability/get-started
//   https://langfuse.com/docs/observability/sdk/instrumentation
//   https://langfuse.com/docs/observability/best-practices
//
// IMPORTANT: this module must be imported *first* in any entrypoint that
// produces traces, before the code being traced. OpenTelemetry has to install
// its global provider before spans are created; a span started earlier is
// silently non-recording.
//
// ── What this is, and what it is deliberately not ───────────────────────────
// Langfuse here is *dev-side observability*: it exists so we can debug why an
// agent did something. It is NOT the audit trail. The audit trail is the typed
// event stream and the append-only audit records in the product itself, which
// have to satisfy a model-risk reviewer and must not depend on a third-party
// SaaS being reachable. The brief draws this line explicitly, so the code does
// too:
//
//   * tracing is entirely optional — no keys means no tracing and byte-identical
//     behaviour, never a crash and never a degraded path;
//   * nothing in the business logic reads back from a span;
//   * losing every trace loses debugging convenience, never evidence.
//
// If you ever find yourself reaching into Langfuse for something the product
// needs, that belongs in the event schema instead.

import { LangfuseSpanProcessor } from "@langfuse/otel";
import { NodeSDK } from "@opentelemetry/sdk-node";

// Both keys are required; a half-configured client would fail on every export.
export const tracingEnabled = Boolean(
  process.env.LANGFUSE_PUBLIC_KEY && process.env.LANGFUSE_SECRET_KEY,
);

// Belt and braces against leaking a credential into a trace. Nothing we
// currently trace carries one, but ingestion inputs are attacker-influenced
// (we ingest third-party catalogs) and W3 will trace model prompts, so the
// cheap guard goes in before it is needed rather than after an incident.
const SECRET_PATTERN = /\b(sk_test_|sk_live_|rk_test_|rk_live_|sk-lf-|pk-lf-|spt_)[A-Za-z0-9_-]+/g;

function maskSecrets({ data }: { data: unknown }): unknown {
  if (typeof data === "string") return data.replace(SECRET_PATTERN, "$1***");
  if (Array.isArray(data)) return data.map((d) => maskSecrets({ data: d }));
  if (data && typeof data === "object") {
    return Object.fromEntries(Object.entries(data).map(([k, v]) => [k, maskSecrets({ data: v })]));
  }
  return data;
}

let processor: LangfuseSpanProcessor | undefined;
let sdk: NodeSDK | undefined;

if (tracingEnabled) {
  processor = new LangfuseSpanProcessor({
    // Langfuse separates traces by environment so local experiments never
    // pollute the numbers a deployed instance reports.
    environment: process.env.LANGFUSE_TRACING_ENVIRONMENT ?? "development",
    mask: maskSecrets,
    // CLI runs are short-lived: a batched exporter can lose the tail of a run
    // when the process exits. The long-running server overrides this below.
    exportMode: process.env.LANGFUSE_EXPORT_MODE === "batched" ? "batched" : "immediate",
  });
  sdk = new NodeSDK({
    spanProcessors: [processor],
    // Without this every trace is attributed to
    // "unknown_service:/path/to/node" — useless once the web app and any
    // future worker also report into the same project.
    serviceName: "openhouse-server",
    // Disable OTel's host/process resource detectors. Left on, they stamp every
    // trace's metadata with the machine name, a stable host UUID, the OS
    // username and the full command line including absolute paths. That is
    // noise in the UI, it is developer PII being shipped to a SaaS, and on a
    // public-repo project it would end up in any screenshot of the trace view.
    // Nothing we need to debug an agent run lives in those fields.
    resourceDetectors: [],
  });
  sdk.start();
}

// Call before a short-lived process exits, or spans die with it. Safe to call
// when tracing is off, and never throws into the caller: a failed trace export
// must not fail an ingest run.
export async function flushTracing(): Promise<void> {
  try {
    await processor?.forceFlush();
  } catch (err) {
    console.warn(`langfuse: flush failed (traces may be lost): ${errorMessage(err)}`);
  }
}

export async function shutdownTracing(): Promise<void> {
  try {
    await sdk?.shutdown();
  } catch (err) {
    console.warn(`langfuse: shutdown failed: ${errorMessage(err)}`);
  }
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// Exported for tests only.
export const __maskSecretsForTest = maskSecrets;
