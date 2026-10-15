# Open House — Technical Design Document (TDD)

Companion to `docs/architecture.md` (the system map). This document is the
detailed **how**: module design, data model, contracts, and the technical
reasoning behind them. It tracks the code as built; planned modules are marked.
`docs/decisions.md` is the authoritative, append-only decision log — this doc
summarizes and explains, it does not override it.

Status: end of **W3** (event schema, product model, ACP merchant endpoints
with live Stripe SPT payment, multi-source catalog ingestion with opt-in
open-web discovery, hand-rolled Intent → Scout → Analyst → Treasurer agent
pipeline with Analyst-decline path, Langfuse tracing with prompt management,
live SSE event log in the web app). Guardian and the two renderers remain
planned.

---

## 1. Design principles

These are the load-bearing constraints from `CLAUDE.md`, restated as design
guidance because every module below reflects them.

1. **Schema-first.** Every event, product, and policy type has exactly one
   definition, in `packages/schema`. Nothing is redefined locally. A missing
   type is added to the schema package first, in its own commit.
2. **One event stream, two renderers.** Every action emits one typed event onto
   one SSE stream. The house renderer may never require data the console lacks
   (see `architecture.md`). This forces the schema to be self-describing.
3. **Boring, explicit code.** The agent loop and the Guardian are teaching
   surfaces; readability beats cleverness. No agent frameworks, no ORMs beyond
   Drizzle, no queues.
4. **Docs before integration.** External protocol shapes (ACP, Stripe) are read
   from the spec, never guessed. Deviations are logged.
5. **Typed results in packages, throw only at app edges.** Services return
   discriminated results; HTTP status/JSON is decided at the route boundary.
6. **Dependency injection for testability.** The server is a factory over its
   dependencies (`db`, `payments`) so tests run in-memory with no sockets or
   secrets.

---

## 2. Module map (as built)

An inbound ACP request flows through three server layers with a strict
separation of concerns, then into the shared schema and the database:

```mermaid
flowchart LR
    client["Agent / curl"] -->|HTTP JSON| routes

    subgraph server["apps/server"]
        routes["acp/routes.ts<br/>HTTP: parse, validate,<br/>map result → status code"]
        service["acp/service.ts<br/>logic: build session,<br/>run payment, persist"]
        types["acp/types.ts<br/>ACP wire types (Zod)<br/>— external protocol"]
        payments["payments/handler.ts<br/>PaymentHandler seam"]
        dbmod["db.ts + db/schema.ts<br/>Drizzle + SQLite"]
    end

    schema["packages/schema<br/>Product, Money, Provenance<br/>(our domain types)"]

    routes --> service
    routes -.validates with.-> types
    service -.validates with.-> types
    service --> payments
    service --> dbmod
    service -.builds from.-> schema
    dbmod -.stores.-> schema
```

**Why the split:** `types.ts` is the *external* protocol surface (ACP), so it
lives in the server, not in `@openhouse/schema` (which holds *our* domain types).
`routes.ts` knows HTTP but no business logic; `service.ts` knows business logic
but no HTTP (it returns a `{ status, body }` result the route translates). This
is what lets the same service be tested directly and driven over HTTP identically.

---

## 3. `packages/schema` — the domain model

### 3.1 Event model

Every event shares one **envelope** and is discriminated by `type`:

```
{ run_id: string, seq: int≥0, ts: ISO-8601, actor: Actor, type: string, payload: {...} }
```

- `seq` is a per-run monotonic ordinal, so any consumer can order a run's stream
  without relying on timestamps.
- `actor` is pinned per event type with `z.literal` (e.g. `guardian.evaluated`
  must have `actor: "guardian"`), so a mislabeled event fails validation.

The 14 lifecycle events are defined once and exposed **two ways**:

- `eventSchemas` — a `Record<type, ZodSchema>` registry. `validateEvent(input)`
  dispatches on `input.type` through this map. Used at every app edge (agent
  emitter, SSE boundary, DB read) so no malformed event reaches a renderer or
  the audit log.
- `Event` — a `z.discriminatedUnion("type", [...])` giving callers a single
  fully-typed union.

The two star payloads are deliberately deep because they *are* the product:
- `analyst.decided` always carries `alternatives_rejected` (each with a reason);
  its `rationale` renders verbatim in the demo.
- `guardian.evaluated` records **all seven** rules on every evaluation (using
  `not_applicable` when silent), each with its own `version`, plus the combined
  `allow | deny | needs_approval`. The record is complete by construction.

### 3.2 Product & value objects

Shared value objects live in `primitives.ts` so a field has one definition:

- `Money = { amount_minor: int, currency: ISO-4217 }` — integer minor units,
  **never floats** (money math on floats is a bug factory).
- `Provenance = { source_id, url, fetched_at }` — required on every product, so
  nothing enters the pipeline without a traceable origin.
- `Product` (in `products.ts`) is the canonical catalog item every ingestion
  source normalizes into and every checkout line item is built from.

---

## 4. `apps/server` — the ACP merchant

### 4.1 Endpoint contract

Implemented subset of the ACP checkout spec
(https://www.agenticcommerce.dev/docs/reference/checkout):

| Method + path | Purpose | Success | Key error codes |
|---|---|---|---|
| `POST /checkout_sessions` | Create session from catalog items | `201` | `400` malformed · `422` unknown product / mixed currency |
| `GET /checkout_sessions/:id` | Retrieve a session | `200` | `404` |
| `POST /checkout_sessions/:id/complete` | Pay via SPT, create order | `200` (+ `order`) | `402` declined · `409` already terminal · `422` not ready |
| `POST /checkout_sessions/:id/cancel` | Cancel an open session | `200` | `404` · `405` completed |

Session status is a subset: `not_ready_for_payment` → `ready_for_payment` →
`completed` / `canceled`. Every response echoes an `API-Version` header. All
error bodies use the ACP `{ messages: [{ type, code, content }] }` shape, so the
failure shape matches the success shape.

### 4.2 Checkout sequence (the happy path we built)

```mermaid
sequenceDiagram
    participant A as Agent / curl
    participant R as acp/routes.ts
    participant S as acp/service.ts
    participant DB as SQLite (Drizzle)
    participant P as PaymentHandler

    A->>R: POST /checkout_sessions {items}
    R->>R: Zod-validate CreateCheckoutSessionRequest
    R->>S: createCheckoutSession(db, req)
    S->>DB: select products WHERE id IN (...)
    S->>S: build line_items + totals, set status
    S->>DB: insert checkout_sessions (session JSON)
    S-->>R: {status:201, body: CheckoutSession}
    R-->>A: 201 CheckoutSession (ready_for_payment)

    A->>R: POST /checkout_sessions/:id/complete {payment_data(spt)}
    R->>R: Zod-validate CompleteCheckoutSessionRequest
    R->>S: completeCheckoutSession(db, id, req, payments)
    S->>DB: load session
    S->>S: guard status (409/422 if not ready)
    S->>P: charge({amount, currency, token, session_id})
    P-->>S: {ok:true, payment_id} | {ok:false, error}
    alt payment ok
        S->>DB: update session → completed + order JSON
        S-->>R: {status:200, body: CheckoutSession + order}
        R-->>A: 200 completed + order
    else declined
        S-->>R: {status:402, messages:[payment_declined]}
        R-->>A: 402
    end
```

### 4.3 Payment abstraction

The ACP `complete` call hands the merchant a **Shared Payment Token (SPT)**; the
merchant turns it into a real charge. That is hidden behind one interface:

```ts
interface PaymentHandler {
  readonly id: string;
  charge(input: { amount_minor; currency; token; session_id }): Promise<
    { ok: true; payment_id: string } | { ok: false; error: string }
  >;
}
```

- **In tests:** `FakePaymentHandler` accepts any well-formed `spt_…` token and
  mints a fake `pi_…` id, so a curl completes a checkout with no secrets and the
  decline path is exercisable in tests.
- **In the server:** `StripePaymentHandler` creates + confirms a Stripe
  PaymentIntent from the SPT — same interface, **zero endpoint changes**.
  Requires `STRIPE_SECRET_KEY` (test mode only, enforced). Verified live
  end-to-end from brief to `pi_…` on Stripe's test rail.

`createApp` picks the handler per environment, so swapping is a one-line injection
and the service and route code never notice.

### 4.4 Data model

```mermaid
erDiagram
    products {
        text id PK
        text title
        text description
        text merchant
        text category
        text tags "JSON string[]"
        text image_url
        text availability "in_stock|low_stock|out_of_stock"
        int  price_amount_minor
        text price_currency
        text provenance_source_id
        text provenance_url
        text provenance_fetched_at
    }
    checkout_sessions {
        text id PK
        text status
        text currency
        text session_json "full CheckoutSession"
        text order_json "Order, set on complete"
        text created_at
        text updated_at
        text expires_at
    }
    products ||..o{ checkout_sessions : "referenced by id in session_json"
```

**Persistence strategy.** `products` is flattened into columns (nested `Money`
and `Provenance` become scalar columns; `tags` is a JSON string) so Scout can
filter by merchant/category/price directly later. `checkout_sessions` stores the
rich, nested ACP `CheckoutSession` as JSON in `session_json` and indexes only
`id`/`status`/`currency` — the wire object is too nested to flatten usefully at
this stage. Migrations are generated by `drizzle-kit` into `drizzle/migrations`.

---

## 5. Testing strategy

- **Schema:** table-driven round-trip test — one valid sample per registry event
  must validate; malformed payloads, mismatched actors, and negative `seq` must
  reject. A guard test fails if a new event type has no sample.
- **ACP endpoints:** the app is built via `createApp({ db })` over an **in-memory
  SQLite** db (`createInMemoryDb()` runs the real migrations), seeded with the
  shared fixtures, and driven through `app.request()` — no socket, no real
  processor. Covers create/get/complete/cancel plus every error branch
  (unknown product, out-of-stock, malformed body, decline, conflict, not-ready).
- **Gate (definition of done):** `pnpm typecheck && pnpm test && pnpm lint` — all
  green. Guardian code additionally requires a failing test *before*
  implementation (TDD), enforced when W4 starts.

---

## 6. Error handling & configuration

- Services return `ServiceResult = { status: number; body: ... }`. Routes are the
  only place that touches HTTP; they map the result's `status` to `c.json(...)`.
- Malformed input (bad JSON or Zod failure) → `400` with an ACP `messages` body,
  produced uniformly by the `readBody` helper.
- Config via env (`.env`, gitignored; names in `.env.example`): `DATABASE_URL`,
  `PORT`, and later `STRIPE_SECRET_KEY`, `ANTHROPIC_API_KEY`, Langfuse keys.
  Claude Code may read `.env.example`, never `.env`. **Test-mode Stripe only.**

---

## 7. Deviations from the ACP spec

Recorded in full in `docs/decisions.md` (W2). Summary: status subset only; no
update endpoint; totals limited to subtotal + total (no tax/fulfillment/
discount); no fulfillment options, 3DS, discounts, or capabilities negotiation;
auth not enforced and `Idempotency-Key` accepted-not-enforced in test mode;
single currency per session; payment via `PaymentHandler` seam (Stripe SPT →
PaymentIntent in the server, fake handler in tests). This list is the skeleton
of teardown #1 ("I implemented Stripe's ACP over eight weekends").

---

## 8. Agent pipeline (as built, W3)

The runtime that turns a brief into a completed purchase. Hand-rolled, no
framework. The full rationale for each choice is in `docs/decisions.md` under
*W3 — Agent pipeline*; this section is the shape.

### 8.1 Shape

Four roles, two of them model-driven, run sequentially over a shared `RunState`:

```
brief → intent (Opus) → scout (deterministic) → analyst (Opus) → treasurer (Haiku, tool use) → run.completed
                                                      │
                                                      └── no fit? → analyst.declined → run.blocked
```

- **Intent** is judgment: free text → structured `Intent` (item, constraints,
  budget, preferences). Model: Opus. Output re-validated against a Zod schema
  before anything else runs.
- **Scout** is lookup: by the time it runs the brief is structured, so retrieval
  over a known catalogue is deterministic. No model, no variance, free.
- **Analyst** is the whole point: scored candidates, a decision carrying every
  rejected alternative with its reason. Model: Opus. Its `rationale` is a
  product surface and part of the audit record.
- **Treasurer** is model-driven with tool use, deliberately: W7's injection clip
  needs an agent that *attempts* a bad tool call so the Guardian can be seen
  refusing it, and this is the one place the repo demonstrates real LLM tool
  use. Model: Haiku.

### 8.2 Contracts, not just types

Model outputs live in their own schemas (`agents/outputs.ts`, on `zod/v4` for
SDK `zodOutputFormat` compatibility), separate from the domain types in
`packages/schema`. Every model output is re-validated crossing that boundary,
so a plausible-but-wrong answer cannot corrupt the event log. Tool JSON Schemas
are derived from the same Zod with `strict: true` so what the model sees and
what we enforce cannot drift.

### 8.3 Analyst decline

`analyst.declined` is its own event, not a nullable `chosen` on
`analyst.decided` — so every consumer (Treasurer, future renderers) can keep
relying on a product being there. It carries `candidates_rejected` for every
candidate; an unexplained candidate makes a decline as unauditable as a
decision. The run then emits `run.blocked` with
`blocked_by: "no_suitable_candidate"` (also used when Scout returns nothing).

### 8.4 Tokens

The buyer-side **Shared Payment Token** is minted per run and scoped to the
exact amount the Analyst decided on (`agents/tokens.ts`, intentionally separate
from `payments/` which is the merchant half). Stripe enforces `max_amount` on
the SPT itself, so a Treasurer that inflates the quantity is refused by the
rail using a ceiling the merchant cannot raise and the agent never sees. This
is the defence-in-depth claim demonstrated *before* the Guardian exists.

### 8.5 Observability

Every agent step is a Langfuse generation; `analyst.decided`'s trace carries
the prompt name, version and `isFallback` flag — "which instructions were in
force when it decided this?" is part of the audit evidence. Prompts live in
Langfuse for editing, and in `src/prompts/definitions.ts` as the fallback
passed into every `prompt.get()`, so no Langfuse key, no network, or an
unknown prompt name all resolve to the committed version and the run proceeds.
Losing Langfuse costs debugging convenience, never function.

### 8.6 Run lifecycle on the wire

`POST /runs` returns 202 with the id immediately; the client tails SSE rather
than holding a request open for a ~65-second run. `/runs/:id/events` replays
persisted events before subscribing, so a client that connects late still sees
the whole run — a trail you can only watch live is not a trail.

### 8.7 Verified live

Brief → intent → 12 candidates from 1,225 GBP products → a decision with 11
reasoned rejections → checkout → a real Stripe test-mode SPT and PaymentIntent
→ `run.completed`. $0.0801 and ~65s per run, 83% of which is the Analyst.

---

## 9. Catalog ingestion (as built, W2 s2 + W3 add-on)

`CatalogSource` interface: `discover() → AsyncIterable<RawProduct>` +
`normalize() → Product`, declared in a typed `sources.yaml`, respecting
robots.txt and machine-published data only (rule 6). Four adapter types:

- **`jsonld`** — fetches a page URL, parses `script[type="application/ld+json"]`,
  handles `@graph` and nested `Offer`. Fixture-tested.
- **`shopify`** — paginated public `/products.json` endpoint. Recorded-JSON tested.
- **`static-file`** — generated JSON export, for stores whose robots.txt blocks us.
- **`websearch`** — populated at run time by the discovery adapter (§9.1).

### 9.1 Open-web discovery (opt-in per run)

A `discover: true` flag on `POST /runs` (CLI: `--discover`) runs *before* Scout
and writes discovered products into the catalogue; Scout then searches the
catalogue as it always did. Two-step, with a deliberate split: Claude's
server-side `web_search` tool returns candidate product URLs, then every page
is fetched through our own `Fetcher` and parsed with the same JSON-LD
extractor the declared sources use. The model is never asked for a price —
a model that invents "£42.99" is indistinguishable from one that read it, right
up until checkout disagrees, and this system spends money. Only
`application/ld+json` is ever read, never rendered HTML, and robots.txt is
still enforced. A product whose JSON-LD states no currency, or a different
currency, is dropped; its "merchant" is the page's host, not a guess at the
trading name. Discovery failing is a degraded run, not a failed one — the
declared catalogue is still there.

---

## 10. Planned (not yet built)

- **Guardian (`packages/guardian`, W4).** A standalone, TDD-first package
  wrapping payment-touching tool calls as middleware: `guardian.evaluate(action)`
  runs the seven checks in order (see `architecture.md` §Guardian sequence),
  folds them into one decision, persists an append-only audit record via an
  injected store, and emits `guardian.evaluated`. Policy is a typed config
  object; each rule carries a version.
- **Renderers (`apps/web`, W5–W6).** Console (timeline, verdict table, audit
  export) and House (PixiJS scene director) both subscribe to the same SSE
  stream — the two-renderer rule. Today the web app has a plain live event log;
  the console and house renderers replace it with richer views over the
  identical stream.
- **Concierge approvals + card rail (W7).** `approval.requested` pauses the run
  for human approve/deny; Stripe Issuing single-use virtual card as the
  alternative rail. Same Guardian path.

---

## 11. Open questions / decisions pending

- **Idempotency** — when to enforce `Idempotency-Key` on create/complete (needed
  before any real-money mode; accepted-not-enforced in test mode today).
- **Audit store shape** — the append-only audit record table (W4) and whether
  the event log and audit records share a table or are separate.
- **Intent reproducibility** — the same brief produces different search terms
  across intent-parse runs; W7's before/after injection clip will need the
  intent pinned and replayed rather than re-parsed.
