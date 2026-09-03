# Open House — Decision Log

Append-only. One line per decision, newest weekend last. Never rewrite history.

## W1 — Foundations

- Event envelope is fixed at `{ run_id, seq, ts, actor, type, payload }`; `seq` is a per-run non-negative ordinal so any consumer can order a run's stream without timestamps.
- Money is stored as integer minor units + ISO-4217 currency (`Money`), never floats.
- Every catalog candidate carries `Provenance` (source_id, url, fetched_at) — no candidate enters the pipeline without a traceable origin.
- Guardian runs **seven** checks, not six: the six commodity spend controls + the stale-quote guard (the differentiator). Reconciled `architecture.md` (was "6 controls") to match the brief §4 list and the playbook.
- `guardian.evaluated` records all seven rules on every evaluation, using `not_applicable` when a rule is silent, so the audit trail never has an unexplained gap. Each rule carries its own `version`.
- `analyst.decided` always includes `alternatives_rejected` (each with a reason); its `rationale` text is treated as a product surface that renders verbatim in the demo.
- Event schema lives in `packages/schema` as a Zod discriminated union on `type`, exposed both as a registry (`eventSchemas`, for `validateEvent` dispatch) and a union (`Event`, for typed consumers). Actor is pinned per event type via `z.literal`.
- Scope held to the 14 canonical lifecycle events; no speculative event types added in W1.

## W2 — Merchant (ACP checkout endpoints, session 1)

Implemented the merchant side of the ACP checkout spec
(https://www.agenticcommerce.dev/docs/reference/checkout) as a **documented
subset**. Endpoints: `POST /checkout_sessions` (create), `GET
/checkout_sessions/:id` (retrieve), `POST /checkout_sessions/:id/complete`,
`POST /checkout_sessions/:id/cancel`. `Product` added to `packages/schema`
(schema-first); catalog + `checkout_sessions` tables added via Drizzle with a
generated migration and a 3-item seed.

**Deviations from the ACP spec (teardown #1 raw material):**
- **Status subset** — model only `not_ready_for_payment`, `ready_for_payment`, `completed`, `canceled`; skip `requires_escalation`, `authentication_required`, `pending_approval`, `complete_in_progress`, `in_progress`, `expired`.
- **No `Update` endpoint** (`POST /checkout_sessions/:id` to mutate items) yet — create + get + complete + cancel only.
- **Totals** limited to `subtotal` + `total`; no `tax` (with jurisdiction breakdown), `fulfillment`, `discount`, `fee`, or tip totals.
- **No fulfillment** — no `fulfillment_options`/`fulfillment_groups`/shipping-vs-digital-vs-pickup variants; sessions are treated as digital/immediate.
- **No 3DS / `authentication_metadata` / `authentication_result`**, no `risk_signals`, no discounts extension, no marketplace seller details, no `capabilities` negotiation.
- **Auth not enforced** — `Authorization` bearer token is not required in test mode (single-merchant demo). `API-Version` is echoed on responses but not validated on requests.
- **`Idempotency-Key` accepted but not enforced** — retries are not yet deduplicated.
- **Single currency per session** — mixed-currency carts are rejected with `422 unsupported` rather than supported via `presentment_currency`/`exchange_rate`.
- **Payment is behind a `PaymentHandler` seam** — a `FakePaymentHandler` (accepts any `spt_…` token) stands in for Stripe so the flow is curl-able and testable without secrets; the real `StripePaymentHandler` (create+confirm a PaymentIntent from the SPT) drops in behind the same interface next.

**Other W2 decisions:**
- `CheckoutSession` is persisted as JSON in `checkout_sessions.sessionJson`, with only `id`/`status`/`currency` indexed as columns — the wire object is too nested to flatten usefully at this stage.
- The Hono app is a dependency-injected factory (`createApp({ db, payments })`) so tests drive it via `app.request()` against an in-memory SQLite db with migrations applied — no socket, no real processor.
- ACP wire types live in `apps/server/src/acp/types.ts`, deliberately NOT in `@openhouse/schema`: they describe an external protocol surface, whereas the schema package holds our own domain types.

## Ingestion scope (W2 session 2, direction set)

- Catalog discovery is **multi-store, not Etsy-only** — Etsy is one entry in `sources.yaml`, not a special case. W2 s2 seeds `sources.yaml` with *many* independent Shopify + JSON-LD stores through the two generic adapters. This is the chosen breadth ("many stores, declared").
- **Open-web product search deferred.** A search/shopping-API-backed adapter (query → structured results across the open web) is a clean future extension of the `CatalogSource` pattern, but not built now — it needs an API key + budget and adds no W2 value beyond the declared-sources approach.
- Reaffirmed the **machine-published-data-only** rule: structured feeds, public JSON endpoints, official APIs only — never human-facing HTML scraping, never bot-detection/robots.txt workarounds. Amazon (Product Advertising API) and full-Etsy (Open API) are therefore API-only and out of scope until those phases.

## W2 — Catalog ingestion (session 2, built)

- Ingestion is a two-adapter `CatalogSource` pattern in `apps/server/src/ingest`, normalizing every source into the canonical `Product`. **JSON-LD adapter** extracts only the `<script type="application/ld+json">` block (via regex) — never rendered HTML — and handles `@graph` + Offer/AggregateOffer. **Shopify adapter** paginates the public `/products.json`. No plugin system, no framework.
- **RawProduct + SourceConfig are server-internal** (`ingest/types.ts`), not in `@openhouse/schema`: ingestion is server machinery, not a shared domain type. `Product` (the output) is the shared type.
- **Currency is declared per-source** in `sources.yaml` because Shopify `products.json` omits it; JSON-LD `priceCurrency` overrides it when present. Money parsed to integer minor units (`Math.round(x*100)`).
- **Product ids are source-scoped** (`"<sourceId>:<nativeId>"`) so re-ingesting **upserts** (updates in place) rather than duplicating — verified idempotent.
- **Fetcher is an injectable seam** (like `PaymentHandler`): real impl does robots.txt gate + on-disk cache (`data/cache`, gitignored) + per-host rate limit; tests inject a fixture-backed fetcher, so no test touches the network.
- **robots.txt is hand-rolled** (best-effort `User-agent: *` Disallow matching) to keep the dependency diet — only `js-yaml` was added (already present transitively).
- **js-yaml imported by name** (`import { load }`) not default — js-yaml v5 is pure ESM with named exports; tsx's native loader rejects a default import.
- **Resilience:** a bad item (unparseable price) or a robots-blocked/HTML-not-JSON page is counted in the summary, never fatal — one bad source/page can't abort a run.
- Verified live: ingested **893 real products from 4 independent merchants** (Allbirds, Death Wish Coffee, The Sill, Naked & Famous) and completed an ACP checkout against an ingested product. Checkout is simulated (test-mode fake handler) against *our* merchant endpoints; we never automate a purchase on the source store — provenance URL deep-links to it.

## W2 — Doc reconciliation (Etsy demoted)

- **Etsy is demoted in the docs to match the code**, which had already moved on: it is one optional declared source in `sources.yaml`, on the identical generic code path as every other store — not the catalog, not the premise, and never a special-cased adapter. Reworded brief §5 (primary rail), §6.1 (consumer demo), §8 W2 row, §11 (scope + Etsy rules), the stack appendix, `plan.md` W2 row, and `architecture.md`'s source node. The demo's claim is now "a catalog nobody staged" rather than "my shop".
- **Brief §10 stays the Etsy bridge, unchanged.** The post-W10 seller-side thread (seller's-eye instrumentation → teardown #3, channel watch, Open API v3 seller agent governed by the Guardian) is genuinely Etsy-specific and is the founder thesis's generalisation step. Etsy-specific work lives there and only there.
- Playbook setup step 0.1.5 no longer implies an Etsy signup; `ETSY_API_KEY`/`ETSY_SHOP_ID` dropped from the playbook's secrets block to match the committed `.env.example`, which never had them. Docs-before-integration rule now names Shopify (a surface we actually integrate) instead of Etsy (one we don't).
- **`CLAUDE.md` is a generated file**: a 4-line "Source docs" preamble spliced into `docs/playbook.md`. Edit the playbook, regenerate. Recorded because a hand-edit to one will silently drift from the other.
- Corrected stale "**six** controls" → seven in `plan.md` and brief §8, reconciling with the W1 decision.

## W2 — Stripe rail (session 3)

- **`StripePaymentHandler` implements the ACP payment step as exactly one Stripe call**: create a PaymentIntent with `payment_method_data[shared_payment_granted_token]` and `confirm=true` (docs: `docs.stripe.com/agentic-commerce/concepts/shared-payment-tokens?agent-seller=seller`). Stripe clones a PaymentMethod off the buyer's instrument and **enforces the SPT's own usage limits** (currency, `max_amount`, expiry) itself. That matters for the thesis: the rail holds a ceiling the seller never sees and cannot raise — an independent layer *below* the Guardian's decision-layer control. Teardown #2's three-layer taxonomy now has a demonstrable rail-layer example in our own code.
- **SPT is a preview API, so we call it via `stripe.rawRequest` with `apiVersion: "2026-04-22.preview"` pinned per request**, not through the typed resource. `stripe@22.5.0` models neither `payment_method_data.shared_payment_granted_token` nor `shared_payment.granted_tokens`; the alternatives were the `public-preview` SDK tag (pins the *whole* SDK, including W7 Issuing, to a preview train) or an `as any` cast (pretends types exist). `rawRequest` + a narrow Zod parse of the response is the honest option and localizes the preview surface to one file. Collapses to a typed call at GA.
- **Non-`succeeded` PaymentIntent statuses are declines, not successes.** `requires_action` (3DS) is a status we deliberately don't model — consistent with the deviations list — so it fails the checkout rather than confirming an order Stripe hasn't settled.
- **The Stripe idempotency key is the ACP session id** (`openhouse_charge_<session_id>`): one checkout session, at most one charge, even if `complete` is retried. This partly closes the "`Idempotency-Key` accepted but not enforced" deviation — enforced now at the *payment* boundary, still not at the endpoint boundary.
- **Live keys are refused at startup**, not merely discouraged. `stripeHandlerFromEnv` throws unless the key is `sk_test_`/`rk_test_`. Rule 5 was previously only documentation; it is now executable.
- **The fake handler stays the default.** With no `STRIPE_SECRET_KEY`, the server still boots and completes checkouts, so a fresh clone works from the README with no secrets and no test touches the network. The Stripe handler takes a one-method `StripeRawClient` interface rather than a `Stripe` instance — same injectable-seam pattern as the ingest fetcher.
- **`verify:stripe` is a manual script, not a test.** It mints a test SPT via `/v1/test_helpers/shared_payment/granted_tokens`, completes a real checkout, then repeats with an SPT scoped *below* the cart total to show Stripe refusing a charge our own code was willing to make. Network- and key-dependent work stays out of `pnpm test` by design.
- **Verified live against Stripe test mode (2026-08-27):** minted a test SPT, completed an ACP checkout for a real ingested product (Allbirds, $105.00) against a real confirmed PaymentIntent, then repeated with an SPT scoped below the cart total. Stripe refused the second: *"The requested amount is greater than the remaining amount capturable with this shared payment granted token."* Our code was willing to make that charge — the rail declined it. That is the rail-layer control in teardown #2's taxonomy, demonstrated rather than asserted, and it is quotable verbatim.
- **No Stripe profile or Agentic Commerce Suite onboarding was needed.** The SPT test helper worked against a plain test-mode account. The seller-onboarding flow (catalog feeds, tax codes, account activation) is for merchants who want Stripe to broker agent sales; we run our own ACP endpoints and use Stripe purely as the processor.
- **Two environment traps cost real time and are worth knowing.** (1) Node's `--env-file` does *not* override a variable already set in the shell — an exported `STRIPE_SECRET_KEY` silently shadows `.env` with no warning, making a correct file look broken. (2) Switching Node versions breaks `better-sqlite3` (`NODE_MODULE_VERSION 115` vs `127`); `pnpm rebuild better-sqlite3` must run *inside* `apps/server`, as it silently no-ops from the repo root. `verify:stripe` now reports the loaded key's shape — prefix, length, last 4 — never its value, so these are distinguishable from a bad key without anyone reading `.env`.

## Langfuse tracing (pre-W3 groundwork)

- **Installed the Langfuse agent skill** (`npx skills add langfuse/skills`) into `.agents/skills/langfuse`, recorded in `skills-lock.json` alongside the Stripe skills. Its instrumentation reference — not memory — drove the implementation, per its own "documentation first" rule and CLAUDE.md rule 4.
- **Langfuse is dev-side observability and is deliberately not the audit trail.** The event stream and append-only audit records remain the product's evidence; Langfuse exists to debug *why* an agent did something. Encoded as three properties, not just prose: tracing is fully optional (no keys → no traces, byte-identical behaviour), nothing in business logic reads back from a span, and flush/shutdown failures warn rather than throw. A test asserts `tracingEnabled === false` without keys so CI can never start shipping spans to someone's project.
- **Traced the ingestion pipeline, not the ACP HTTP endpoints.** Langfuse's own best practices define a trace as one self-contained unit of work and explicitly say to filter out HTTP and database noise. An ingest run is a pipeline execution; a checkout POST is not. Checkout will appear in W3 traces where it belongs — as `tool` observations *inside* an agent run.
- **Observation names are static verbs** (`ingest-catalog`, `ingest-source`), never `ingest-allbirds`: names identify operations, and per-run identity goes in span input where it stays filterable without fragmenting the tree. A source with errors is marked `WARNING` so a failed source is findable rather than buried inside an otherwise-green run.
- **Chose SDK v5** (`@langfuse/tracing` + `@langfuse/otel` + `@opentelemetry/sdk-node`, pinned 5.11.0 / 0.221.0). v5 is OpenTelemetry-based, so setup must be imported before any traced code or spans are silently non-recording — the ingest CLI imports it first, with a comment saying why. The processor's default `shouldExportSpan` already drops non-Langfuse OTel spans, which gives us the "no HTTP/db noise" property for free.
- **`exportMode: "immediate"` for CLI runs** (overridable to `batched` via `LANGFUSE_EXPORT_MODE`): batched export loses the tail of a short-lived process, which is usually the part worth looking at.
- **A mask function strips credential-shaped strings** (`sk_test_`/`rk_`/`sk-lf-`/`pk-lf-`/`spt_`) from span payloads before export. Nothing traced today carries one, but ingestion input is attacker-influenced third-party catalog data and W3 will trace model prompts — the guard goes in before it is needed, with a test that it doesn't mangle ordinary product URLs.
- **Verified and audited against live Langfuse (2026-08-28).** Ran the instrumented ingest, fetched the trace back through the public API, and audited it against `langfuse.com/docs/observability/best-practices`. Two gaps found and fixed: (1) every trace was attributed to `unknown_service:/path/to/node` — fixed with `serviceName: "openhouse-server"`, which matters once the web app also reports into this project; (2) OTel's default host/process resource detectors were stamping each trace with the machine name, a stable host UUID, the OS username and the full command line with absolute paths — developer PII shipped to a SaaS, and visible in any screenshot of the trace view on a public-repo project. Fixed with `resourceDetectors: []`, and the sources path in trace metadata reduced to its basename for the same reason. Re-ran and re-fetched to confirm both.
- **The failure path was exercised deliberately**, not assumed: an ingest against an unreachable store produced a root span at `WARNING` and a source span at `WARNING` with `statusMessage: "fetch failed"`, while the healthy source in the same run stayed `DEFAULT`. A broken source is findable in Langfuse instead of buried in an otherwise-green run.

## Prompt management (W3 groundwork)

- **Prompts live in Langfuse for editing and versioning, and in the repo for guarantees.** Every `prompt.get()` passes the committed text from `src/prompts/definitions.ts` as its `fallback`, so no keys, no network, or an unknown prompt name all resolve to the committed version and the run proceeds unchanged. This deliberately preserves the property established when tracing went in: losing Langfuse costs debugging convenience, never function. Without the fallback, prompt management would have quietly made a SaaS load-bearing in the path of every purchase — the opposite of the thesis.
- **The prompt's name, version and `isFallback` are attached to the traced generation.** `analyst.decided`'s rationale is a product surface *and* part of the audit record, so which instructions were in force is part of the evidence — "why did it decide that?" is unanswerable otherwise. It also makes repo-vs-Langfuse drift visible in the trail instead of silent.
- **Pushing creates a new version rather than overwriting.** Langfuse keeps history, so a prompt tuned in the UI is superseded by a push, never destroyed, and stays rollback-able. The standing risk is the reverse direction: a UI edit that is never copied back into `definitions.ts` leaves the committed fallback behind the version actually serving traffic, so the day Langfuse is unreachable you silently get the old behaviour. `isFallback` in the trace is the detector.
- **`prompts:push` fails on a variable mismatch** — a template using `{{x}}` without declaring it, or declaring one it never uses. A mismatched variable compiles to a literal `{{placeholder}}` that the model reads as text; cheaper to catch at push time than to notice in a trace.
- **An unsupplied variable is left visible rather than blanked.** A stray `{{region}}` in a trace is a bug you notice; an empty string is one you don't.
- **Three prompts, written for reasoning models** per the Langfuse skill's prompt-engineering guidance — goal-level instructions rather than micro-managed steps, and rules that explain *why* so the model generalizes them. The Analyst's prompt already frames third-party listing text as untrusted data rather than instructions; W7 hardens it further, but it reads real merchant descriptions from day one, so the framing ships with v1.
