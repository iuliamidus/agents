# Open House — Technical Design Document (TDD)

Companion to `docs/architecture.md` (the system map). This document is the
detailed **how**: module design, data model, contracts, and the technical
reasoning behind them. It tracks the code as built; planned modules are marked.
`docs/decisions.md` is the authoritative, append-only decision log — this doc
summarizes and explains, it does not override it.

Status: end of **W2 session 1** (event schema, product model, ACP merchant
endpoints in test mode).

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

- **Today:** `FakePaymentHandler` accepts any well-formed `spt_…` token and mints
  a fake `pi_…` id, so a curl completes a checkout with no secrets and the
  decline path is exercisable in tests.
- **Next:** `StripePaymentHandler` creates + confirms a Stripe PaymentIntent from
  the SPT — same interface, **zero endpoint changes**. Requires `STRIPE_SECRET_KEY`
  (test mode) and the `stripe` dependency.

`createApp` defaults to the fake handler, so the swap is a one-line injection.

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
single currency per session; payment behind the fake handler. This list is the
skeleton of teardown #1 ("I implemented Stripe's ACP over eight weekends").

---

## 8. Planned technical design (design intent)

Brief design notes for modules not yet built; each gets fleshed out in its
weekend.

- **Guardian (`packages/guardian`, W4).** A standalone, TDD-first package
  wrapping payment-touching tool calls as middleware: `guardian.evaluate(action)`
  runs the seven checks in order (see `architecture.md` §Guardian sequence),
  folds them into one decision, persists an append-only audit record via an
  injected store, and emits `guardian.evaluated`. Policy is a typed config
  object; each rule carries a version.
- **Agent pipeline (`apps/server/src/agents`, W3).** Hand-rolled sequential
  loop with shared `RunState`; each role is `(state, tools) => events`. Scout
  uses catalog sources as tools; Analyst emits `analyst.decided`; Treasurer
  calls the ACP endpoints above — every payment-touching call routed through the
  Guardian. Anthropic SDK with tool use.
- **Ingestion (`apps/server/src/ingest`, W2 s2).** `CatalogSource` interface
  (`discover() → AsyncIterable<RawProduct>`) + `normalize() → Product`. Two
  adapters: schema.org JSON-LD and Shopify `products.json`, declared in a typed
  `sources.yaml`. Machine-published data only; respect robots.txt.
- **Renderers (`apps/web`, W5–W6).** Console (timeline, verdict table, audit
  export) and House (PixiJS scene director) both subscribe to the same SSE
  stream — the two-renderer rule.

---

## 9. Open questions / decisions pending

- **Stripe now vs. after ingestion** — whether to wire `StripePaymentHandler`
  before or after W2 session 2.
- **Idempotency** — when to enforce `Idempotency-Key` on create/complete (needed
  before any real-money mode).
- **Audit store shape** — the append-only audit record table (W4) and whether
  the event log and audit records share a table or are separate.
- **`treasurer.checkout_created` / `payment_authorized` mapping** — how the agent
  pipeline's events line up with the ACP session lifecycle (W3).
