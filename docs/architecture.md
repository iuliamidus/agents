# Open House — System Architecture

Governed agentic-commerce demo. AI agents shop and pay through a policy/audit
gateway; every action emits one typed event, and two renderers consume the
identical stream. This document is the map; `docs/brief.md` is the rationale,
`docs/plan.md` is the schedule, `docs/design.md` is the detailed technical
design, and `docs/decisions.md` is the running decision log.

## Technology stack

| Concern | Choice | Notes |
|---|---|---|
| Language | TypeScript (ESM), Node 22 LTS | strict mode across the monorepo |
| Monorepo | pnpm workspaces | `apps/*` + `packages/*`, shared `tsconfig.base.json` |
| Server | Hono on `@hono/node-server` | ACP endpoints + SSE `/events` stream |
| Web | Next.js (App Router) + Tailwind + shadcn/ui | plain live event log today; console + house renderers planned |
| Validation | Zod | one schema layer; source of runtime + static types |
| Database | SQLite via better-sqlite3 + Drizzle ORM | catalog + sessions + persisted events; append-only audit log in W4 |
| Payments | Stripe test mode | SPT → PaymentIntent handler verified live; fake handler kept for tests |
| Agents | Anthropic TypeScript SDK (Opus for Intent/Analyst, Haiku for Treasurer tool use) | hand-rolled sequential loop, no agent framework |
| Tracing | Langfuse (dev-side) + prompt management with repo-committed fallbacks | per-agent-step traces live |
| Lint/format | Biome | `pnpm lint`, `pnpm format` |
| Tests | Vitest | `pnpm test` (all packages) |
| CI | GitHub Actions | typecheck + test + lint on push |

## Repository layout

```
apps/
  server/            Hono: ACP merchant endpoints, SSE stream, agent runtime
    src/
      acp/           checkout endpoints: types (wire), service (logic), routes (HTTP)
      agents/        hand-rolled Intent → Scout → Analyst → Treasurer pipeline
                     roles, outputs (model-facing Zod), tokens (SPT minting), run orchestrator
      ingest/        CatalogSource adapters: json-ld, shopify, websearch, static-file
      ingest/discover.ts   open-web product discovery via Claude web_search + JSON-LD
      db/            Drizzle schema, seed data, seed CLI
      payments/      PaymentHandler seam (FakePaymentHandler + StripePaymentHandler)
      prompts/       Langfuse prompt management with committed fallbacks
      observability/ Langfuse tracing, credential masking
      app.ts         createApp({ db, payments }) — DI factory
      db.ts          db connection, migrations, in-memory test db
  web/               Next.js: /runs list, /runs/[id] live event log (console + house planned)
packages/
  schema/            Zod: event model (14 types), product model, shared value objects
  guardian/          the OSS policy + audit gateway (planned W4, TDD)
docs/                brief, playbook, plan, architecture, design, decisions
```

## Component diagram

```mermaid
flowchart TB
    human["Human<br/>(types a brief, approves/denies)"]

    subgraph web["apps/web — Next.js"]
        house["House mode<br/>(PixiJS scene director)"]
        console["Console mode<br/>(timeline, verdicts, audit export)"]
    end

    subgraph server["apps/server — Hono / Node 22"]
        subgraph pipeline["Agent pipeline (hand-rolled sequential, shared state)"]
            scout["Scout<br/>discovery agent"]
            analyst["Analyst<br/>comparison / decision agent"]
            treasurer["Treasurer<br/>checkout executor"]
            concierge["Concierge<br/>human-in-the-loop"]
        end
        guardian["Guardian gateway<br/>7 checks + audit record<br/>(6 standard + stale-quote guard)<br/>(packages/guardian)"]
        merchant["ACP merchant endpoints<br/>checkout create / retrieve / complete / cancel"]
        ingest["Catalog ingestion<br/>CatalogSource adapters → Product<br/>(json-ld · shopify · static-file · websearch)"]
        discover["Open-web discovery<br/>web_search → JSON-LD<br/>(opt-in per run)"]
        emitter["Event emitter<br/>→ SSE /events stream"]
    end

    subgraph packages["Shared packages"]
        schema["packages/schema<br/>Zod: events, products, intents,<br/>policies, audit records"]
    end

    db[("SQLite + Drizzle<br/>catalog + append-only audit log")]

    subgraph external["External surfaces"]
        anthropic["Anthropic API<br/>(agent reasoning / tool use)"]
        stripe["Stripe test mode<br/>(ACP payment + Issuing card rail)"]
        sources["Catalog sources<br/>JSON-LD pages · Shopify products.json<br/>(many independent stores, declared in sources.yaml)"]
        langfuse["Langfuse<br/>(dev-side tracing)"]
    end

    human -->|brief| scout
    scout --> analyst --> treasurer
    concierge -.->|approval request| human
    human -.->|approve / deny| concierge

    scout --> ingest
    discover --> ingest
    discover -->|Claude web_search| anthropic
    ingest --> sources
    ingest --> db
    treasurer --> merchant
    merchant --> stripe

    treasurer -->|payment-touching tool calls| guardian
    analyst -.-> guardian
    guardian --> db

    pipeline --> anthropic
    pipeline --> emitter
    guardian --> emitter
    emitter --> db
    emitter -->|SSE| house
    emitter -->|SSE| console
    console -->|export| human

    pipeline -.-> langfuse

    schema -.->|validates| pipeline
    schema -.->|validates| guardian
    schema -.->|validates| emitter
    schema -.->|validates| ingest
```

## Implementation status

The diagram shows the whole system; this table is what actually exists today
(end of W3). See `docs/plan.md` for the weekend schedule.

| Component | Status | Where |
|---|---|---|
| Event schema (14 lifecycle events) | ✅ built | `packages/schema` |
| Product / catalog model | ✅ built | `packages/schema`, `apps/server/src/db` |
| ACP merchant endpoints (create/get/complete/cancel) | ✅ built (documented subset, test mode) | `apps/server/src/acp` |
| Payment seam (`PaymentHandler` + fake + Stripe) | ✅ built, Stripe verified live | `apps/server/src/payments` |
| SSE `/events` stream | ✅ built (persisted + live replay) | `apps/server/src/app.ts` |
| Catalog ingestion (JSON-LD + Shopify + static-file) | ✅ built (multi-store, `sources.yaml`) | `apps/server/src/ingest` |
| Open-web discovery (`web_search` + JSON-LD) | ✅ built, opt-in per run | `apps/server/src/ingest/discover.ts` |
| Agent pipeline (Intent → Scout → Analyst → Treasurer) | ✅ built, live end-to-end | `apps/server/src/agents` |
| Analyst decline path (`analyst.declined`, `no_suitable_candidate`) | ✅ built, verified live | `packages/schema`, `apps/server/src/agents` |
| Langfuse tracing + prompt management | ✅ built (committed fallbacks) | `apps/server/src/observability`, `src/prompts` |
| Plain live event log (web) | ✅ built | `apps/web/app/runs` |
| Guardian gateway (7 checks + audit) | ⬜ W4 (next) | `packages/guardian` |
| Console renderer (verdicts, export) | ⬜ W5 | `apps/web` |
| House renderer (PixiJS) | ⬜ W6 | `apps/web` |
| Concierge approvals + Issuing card rail | ⬜ W7 | — |

## The two-renderer rule (brief §2)

Every agent action emits a single structured event — who acted, what they did,
why, which inputs were considered, the policy verdict, and the rail used — onto
one Server-Sent Events stream. Both renderers subscribe to that **identical**
stream: **House mode** stages the run as a dollhouse, characters acting out the
pipeline for demos and virality, while **Console mode** presents the same events
as an enterprise audit view — timeline, policy verdicts, transaction table, and
exportable audit log. The load-bearing constraint is that the house may never
require any data the console lacks: if a scene beat needs information that isn't
already in the event stream the console can render, scope has drifted and the
build stops until the data moves into the shared schema. This keeps the charming
demo and the enterprise artifact provably in sync — they are two views of one
source of truth, never two implementations that can diverge.

## Happy-path event flow (one purchase)

The canonical event lifecycle for a brief that completes without escalation.
Every event shares the envelope `{ run_id, seq, ts, actor, type, payload }` and
is validated against `packages/schema` before it reaches the stream, the DB, or
either renderer.

1. `run.created` (system) — the brief text enters the system.
2. `brief.parsed` (system) — free text → structured `Intent` (item, constraints, budget, preferences).
3. `scout.source_queried` (scout) — one per catalog source consulted.
4. `scout.candidate_added` (scout) — one per discovered `ProductRef`, each carrying provenance.
5. `analyst.shortlisted` (analyst) — scored candidates against weighted criteria.
6. `analyst.decided` (analyst) — the choice, its rationale, and every `alternatives_rejected` with a reason.

Decline branch: when no candidate is worth buying, step 6 is `analyst.declined`
(analyst) instead — the reason, and every candidate in `candidates_rejected` —
followed by `run.blocked` (system) with `blocked_by: "no_suitable_candidate"`.
The Treasurer never runs and no checkout session is opened. Scout finding no
candidates at all ends the same way, straight after step 4.
7. `guardian.evaluated` (guardian) — the gateway verdict; see the sequence below.
8. `treasurer.checkout_created` (treasurer) — ACP checkout session opened for the approved action.
9. `treasurer.payment_authorized` (treasurer) — payment authorized on the chosen rail (`acp` or `card`).
10. `run.completed` (system) — terminal success.

Escalation branch: when the Guardian verdict is `needs_approval`, the run pauses
after step 7 and emits `approval.requested` (concierge) → `approval.granted` or
`approval.denied` (human) before continuing or ending in `run.blocked`. A `deny`
verdict skips straight to `run.blocked` (system) with the tripped rule recorded.

## Guardian evaluation sequence

Every payment-touching action passes through the Guardian in a fixed order. This
is the six-step sequence behind a single `guardian.evaluated` event:

1. **Receive** the proposed action — what, how much, from whom, and against which quote (`ProposedAction`).
2. **Run all seven checks** against it: per-transaction cap · session budget · velocity limit · merchant allowlist · category rules · tiered approval threshold (auto/notify/require-human) · stale-quote guard. The first six are the commodity spend controls; the stale-quote guard (block if price/availability moved >X% since Scout's quote) is the differentiator.
3. **Combine** the individual verdicts into one decision: `allow`, `deny`, or `needs_approval`.
4. **Escalate if `needs_approval`** — pause the run and hand off to the Concierge (dashboard queue now; ElevenLabs voice call in W10).
5. **Write the record** — every rule checked, each individual verdict, the rule version, and the final outcome, as an append-only audit record.
6. **Emit `guardian.evaluated`** — the one event both the console (verdict table) and the house (the door opens, or the Guardian refuses to open it) render from.

The record is complete by construction: all seven rules appear in every
evaluation, using `not_applicable` when a rule had nothing to say, so the audit
trail never has to explain a silent gap.
