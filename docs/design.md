# Open House — Technical Design Document (TDD)

Companion to `docs/architecture.md` (the system map). This document is the
detailed **how**: module design, data model, contracts, and the technical
reasoning behind them. It tracks the code as built; planned modules are marked.
`docs/decisions.md` is the authoritative, append-only decision log — this doc
summarizes and explains, it does not override it.

Status: **W3b** built. A brief leads to a live search, a reasoned decision, and
one of two endings: the shop's own checkout link, or a Stripe test payment.
There is no stored catalogue. One thing is still to be confirmed live: a full run
through web search (see `decisions.md`). **Next is W4**, the Guardian.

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

    schema["packages/schema<br/>Quote, Money<br/>(our domain types)"]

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

The 18 lifecycle events are defined once and exposed **two ways**:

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

### 3.2 Quote & value objects

Shared value objects live in `primitives.ts` so a field has one definition:

- `Money = { amount_minor: int, currency: ISO-4217 }` — integer minor units,
  **never floats** (money math on floats is a bug factory).
- `Quote` (in `quotes.ts`) is one live price seen once by one run (§9.1). It
  carries its own source, links and fetch time, so nothing enters the pipeline
  without a traceable origin.

---

## 4. `apps/server` — the ACP merchant

### 4.1 Endpoint contract

Implemented subset of the ACP checkout spec
(https://www.agenticcommerce.dev/docs/reference/checkout):

| Method + path | Purpose | Success | Key error codes |
|---|---|---|---|
| `POST /checkout_sessions` | Create session from quotes, by `quote_id` | `201` | `400` malformed · `422` unknown or old quote / currency mismatch |
| `GET /checkout_sessions/:id` | Retrieve a session | `200` | `404` |
| `POST /checkout_sessions/:id/complete` | Pay via SPT, create order | `200` (+ `order`) | `402` declined · `409` already terminal or expired · `422` not ready |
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
    S->>DB: find each quote in the event log
    S->>S: build line_items + totals, set status
    S->>DB: insert checkout_sessions (session JSON)
    S-->>R: {status:201, body: CheckoutSession}
    R-->>A: 201 CheckoutSession (ready_for_payment)

    A->>R: POST /checkout_sessions/:id/complete {payment_data(spt)}
    R->>R: Zod-validate CompleteCheckoutSessionRequest
    R->>S: completeCheckoutSession(db, id, req, payments)
    S->>DB: load session
    S->>S: guard status and expiry (409/422)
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
    runs {
        text id PK
        text brief "verbatim"
        text status "running|completed|blocked|failed"
        text intent_json
        text created_at
        text updated_at
    }
    events {
        text id PK
        text run_id
        int  seq "unique per run"
        text ts
        text actor
        text type
        text payload_json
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
    runs ||--o{ events : "append-only log"
    events ||..o{ checkout_sessions : "item id is a logged quote_id"
```

**Persistence strategy.** Events are the source of truth, and nothing stores a
price anywhere else. `checkout_sessions`, for sandbox runs only, stores the
rich, nested ACP `CheckoutSession` as JSON in `session_json` and indexes only
`id`/`status`/`currency` — the wire object is too nested to flatten usefully at
this stage. Migrations are generated by `drizzle-kit` into `drizzle/migrations`.

---

## 5. Testing strategy

- **Schema:** table-driven round-trip test — one valid sample per registry event
  must validate; malformed payloads, mismatched actors, and negative `seq` must
  reject. A guard test fails if a new event type has no sample.
- **ACP endpoints:** the app is built via `createApp({ db })` over an **in-memory
  SQLite** db (`createInMemoryDb()` runs the real migrations), given a few logged
  quotes, and driven through `app.request()` — no socket, no real
  processor. Covers create/get/complete/cancel plus every error branch
  (unknown or old quote, changed currency, expired session, out-of-stock, malformed body, decline, conflict, not-ready).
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

Four roles, all model-driven, run sequentially over a shared `RunState`:

```
brief → intent (Opus) → scout (Sonnet, tool use) → analyst (Opus) → treasurer (Haiku, tool use) → run.completed
                                                      │
                                                      └── no fit? → analyst.declined → run.blocked
```

- **Intent** is judgment: free text → structured `Intent` (item, constraints,
  budget, preferences). Model: Opus. Output re-validated against a Zod schema
  before anything else runs.
- **Scout** is a bounded search agent (§9.2). Which queries to try, which results
  are the right kind of item, and when to stop are judgment. Reading a price is
  not, so code does that. Model: Sonnet at low effort.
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
is the defence-in-depth claim demonstrated *before* the Guardian exists. It
holds on Stripe only: the fake handler used without a key enforces no ceiling.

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
than holding a request open. `/runs/:id/events` simply reads the log forwards
until the run ends. There is no separate live channel, so a viewer who connects
late, or from another process, misses nothing. A run silent for 15 minutes is
closed as failed, with an event saying so (`agents/abandoned.ts`).

### 8.7 Verified live

Both endings, on 2026-12-28, 46 seconds each: a casserole pot bought in Stripe
test mode, and a map handed over as a shop's checkout link. (In W3, over the old
catalogue, a run cost $0.08 and took about 65 seconds.)

---

## 9. Live discovery (W3b)

Replaces catalogue ingestion. **Built.** The `products` table and
`ingest/` code are gone.

### 9.1 `Quote`

One live price, seen once, by one run:

| Field | Notes |
|---|---|
| `quote_id` | minted by our code; the only thing agents pass on |
| `source` | `shopify_catalog` or `web` |
| `product_ref`, `variant_ref` | the source's own ids, needed to re-quote the same item |
| `title`, `merchant`, `merchant_domain`, `category` | the domain, not a guessed trading name, for web finds |
| `description` | an excerpt; third-party text, always treated as untrusted |
| `price`, `availability` | parsed by code from the source's structured data |
| `product_url`, `checkout_url` | exactly as returned; `checkout_url` is null for web finds |
| `fetched_at` | when the network call returned, never when we stored it |

A quote in a currency other than the run's is dropped, as today. Nothing in our
code converts. The catalogue does return the odd foreign-currency result even
when asked for GBP, so the check is needed there too. It also applies the price
ceiling in USD at its own exchange rate, so the budget is checked again in code.

### 9.2 Scout as a search agent

A bounded, hand-rolled tool loop, the same shape as the Treasurer's:

- **`search_catalog`** — our code calls the
  [Shopify Global Catalog](https://shopify.dev/docs/agents/catalog/global-catalog)
  (`https://catalog.shopify.com/api/ucp/mcp`, JSON-RPC) with the query, price
  ceiling, currency and ships-to country. No token; each request names a public
  agent profile URL. A quote is for one **variant** (a size, a colour), and
  `lookup_catalog` with that variant id is the re-quote.
- **`web_search`** — Claude's server-side search, for finding pages.
- **`read_product_page`** — our fetcher, then the existing JSON-LD reader. Never
  rendered HTML, robots.txt enforced, no cache. Two traps seen live: a page may
  list several variants at different prices, so the reader must match the exact
  one; and stores may price by the visitor's location, so a server outside the
  UK can be shown USD.
- **`nominate`** — ends the search with a list of `quote_id`s and is the only
  way a candidate reaches the Analyst.

The tool list is fixed for the whole run. Claude's thinking is tied to the exact
tools it was given, and the API rejects a turn where they changed.

Limits are enforced outside the model (`SCOUT_LIMITS`; the API holds the web
search one): 4 catalogue searches, 3 web searches, 6 page reads, 8 nominations, 90 seconds of searching. The model picks
the URLs, so Scout can only open pages that `web_search` returned in this run,
and `sources/public-web.ts` treats each as hostile: https only, public addresses
only (checked on the address actually connected to, and again at every
redirect), robots.txt, a time limit and a size limit.

A page that shows a price range, or several prices without saying what each is
for, yields nothing. A Shopify title gets its options added, because a price is
for one size and the title alone doesn't say which.

One source failing is a degraded run, not a failed one. Expect the web to be
thin: in our October test all four large UK retailers answered 403, and we do
not work around that.

### 9.3 Passing quotes

Search results return to Scout as tool results. Only nominated quotes are
written to the log, as `scout.candidate_added`; other results are counted in
`scout.source_queried` and dropped with the run. From there every tool and model output
refers to a `quote_id`, and code resolves it against this run's events. An id
this run never recorded is an error, the rule the Analyst already follows for
invented product ids.

### 9.4 Checkout from a quote

- **Treasurer's tool** takes `quote_id` and `quantity`, nothing else. The
  quantity ceiling stays above 1 on purpose: W7 needs an attempt to refuse.
- **Store check, first:** code compares the quote with the shop's own page
  (`agents/store-check.ts`). The result is a match, a different price, a
  different currency, or unknown. Unknown is never treated as a match.
- **`human`:** the tool takes only a `quote_id`, because the shop's link is for
  one item. It returns the quote's `checkout_url`, or `product_url` for a web
  find. We never submit a payment to a real store.
- **`sandbox`:** creates an ACP session whose item id is the `quote_id`, priced
  from the approved re-quote. The Stripe token is scoped to the amount the
  Guardian approved, rather than the Analyst's figure as today.
- **Until W4** the endings run without a Guardian. That is acceptable because
  neither can move real money.

### 9.5 Testing and demos

Sources sit behind an interface like the existing `Fetcher`, so tests use
recorded responses and never touch the network. Live runs don't repeat, so
demos replay a recorded run from its events, and the W7 before/after comparison
feeds the Analyst the same recorded quotes twice.

---

## 10. Planned after W3b

- **Guardian (`packages/guardian`, W4).** A standalone, TDD-first package
  wrapping checkout tool calls as middleware. `guardian.evaluate(action)`
  fetches a fresh quote through an injected function, runs the seven checks
  (see `architecture.md` §Guardian evaluation sequence), folds them into one
  decision, persists an append-only audit record via an injected store, and
  emits `guardian.requoted` and `guardian.evaluated`. Policy is a typed config
  object; each rule carries a version. An approval covers one `quote_id`,
  quantity and maximum amount, and the price is checked again after it.
- **Renderers (`apps/web`, W5–W6).** Console and House both subscribe to the
  same SSE stream. A design pass comes first: the interface should serve humans
  and agents equally well (`plan.md`, "Later").
- **Concierge approvals + card rail (W7).** `approval.requested` pauses the run
  for a human; Stripe Issuing single-use virtual card as the alternative
  sandbox rail. Same Guardian path.

---

## 11. Open questions / decisions pending

- **Idempotency** — when to enforce `Idempotency-Key` on create/complete (needed
  before any real-money mode; accepted-not-enforced in test mode today).
- **Audit store shape** — the append-only audit record table (W4) and whether
  the event log and audit records share a table or are separate.
- **Keeping quoted prices** — Shopify's usage guidelines cap price caching at 10
  minutes, and its API terms (§2.3.14) forbid building a product index or
  requesting more data than needed. Neither addresses audit records. Until
  Shopify confirms, log only nominated quotes and only the fields in §9.1. If
  it isn't allowed, the log keeps the decision and a reference, not the price.
- **Unverifiable shops** — some shops refuse the store check (Blacks answered
  403), so the human is told the price is unconfirmed. Decide in W4 whether the
  Guardian should require approval for these. Converted prices, the reason for
  the check, are settled: shown to a human, and a sandbox run stops.
- **Category rules** — catalogue results carry no category field, so the
  Guardian's category rule needs another basis: a category filter on the search,
  or a classification that is recorded as ours.
- **Who counts as human** — approvals need a credential agents never hold, yet
  the project has no user accounts by design.
- **Final total** — in `human` mode shipping and tax are set at the store, after
  the Guardian has ruled on the item price. The catalogue gives shipping
  estimates, but not for every item, and some look wrong for the public (one was
  titled "Free Standard (Staff)"). Decide whether unknown shipping should itself
  require approval.

Settled by W3b: *intent reproducibility*. Comparisons replay recorded quotes
(§9.5), so the parser no longer has to produce identical terms twice.

---

## 12. Known defects (audit of 2026-12-28)

All fixed in W3b, each with a test.

1. ✅ **The trail could record the wrong purchase.** The Treasurer's tool accepted any
   product and quantity, and `run.completed` reported the Analyst's choice and
   price rather than what was charged. Reproduced with the fake handler: ten of
   a different item for £400 against a £50 decision. Now the tool refuses any quote
   but the chosen one, and the trail reports what was paid for. An inflated
   *quantity* still goes through on the fake handler: refusing it is the
   Guardian's job (W4).
2. ✅ **`payment_id` held our order id.** The processor's id was discarded in
   `acp/service.ts`, so a run couldn't be reconciled with Stripe.
3. ✅ **Scout reported every source as `shopify`** (`agents/roles.ts`).
4. ✅ **Checkout accepted bad sessions:** an expired session could still be paid,
   and the caller's `currency` overrode the item's own.
5. ✅ **robots.txt rules were missed** when user agents were grouped, when a rule
   used `*`, or when it named our bot. Now follows RFC 9309, including staying
   out when a failing site can't serve the file.
6. ✅ **The run stream had gaps:** events emitted during replay could be missed,
   and an unknown run id streamed forever.
7. ✅ **Rejections weren't checked for completeness.** A candidate the Analyst
   passes over in silence is now recorded as having been given no reason.
8. ✅ **Runs left `running`** after a crash were never closed.

Removed along with the catalogue: page caching that never expires while stamping
a fresh `fetched_at`, Finisterre prices stored in the wrong currency, and web
finds from two shops overwriting each other when they share a SKU.

Before deploying (W8): no authentication or rate limit on the API, and
dependency advisories, chiefly in `next`.
