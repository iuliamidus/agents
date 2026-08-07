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
