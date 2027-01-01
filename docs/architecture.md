# Open House — System Architecture

Governed agentic-commerce demo. AI agents shop and pay through a policy/audit
gateway; every action emits one typed event, and two renderers consume the
identical stream. This document is the map; `docs/brief.md` is the rationale,
`docs/plan.md` is the schedule, `docs/design.md` is the detailed technical
design, and `docs/decisions.md` is the running decision log.

> **Target vs. today.** The diagram and data flow below describe the target:
> agents that search live, with no stored product catalogue. All of it
> works today. The
> [implementation status](#implementation-status) table says which is which.

## Technology stack

| Concern | Choice | Notes |
|---|---|---|
| Language | TypeScript (ESM), Node 22 LTS | strict mode across the monorepo |
| Monorepo | pnpm workspaces | `apps/*` + `packages/*`, shared `tsconfig.base.json` |
| Server | Hono on `@hono/node-server` | ACP endpoints + SSE `/events` stream |
| Web | Next.js (App Router) + Tailwind + shadcn/ui | the house, a strip of six steps, and a plain log; console planned |
| Validation | Zod | one schema layer; source of runtime + static types |
| Database | SQLite via better-sqlite3 + Drizzle ORM | runs, events, audit records and sandbox checkout sessions |
| Live product data | Shopify Global Catalog (UCP over MCP); Claude `web_search` + JSON-LD | live. Called per run, never stored as a catalogue |
| Payments | Stripe test mode, sandbox runs only | SPT → PaymentIntent handler verified live; fake handler kept for tests |
| Agents | Anthropic TypeScript SDK (Opus for Intent/Analyst, Sonnet for Scout, Haiku for Treasurer) | hand-rolled sequential loop, no agent framework |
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
                     tools/ is what agents can do; guard.ts puts the Guardian in
                     front of every tool that can lead to a payment
      guardian/      the demo limits, and the audit store in SQLite
      sources/       where Scout looks: Shopify catalogue client, guarded page
                     fetcher, robots.txt, product-page (JSON-LD) reader, and
                     requote (one exact item's price again)
      db/            Drizzle schema
      payments/      PaymentHandler seam (FakePaymentHandler + StripePaymentHandler)
      prompts/       Langfuse prompt management with committed fallbacks
      observability/ Langfuse tracing, credential masking
      app.ts         createApp({ db, payments }) — DI factory
      db.ts          db connection, migrations, in-memory test db
  web/               Next.js: /runs list, /runs/[id] the house, the step strip and the log (console planned)
packages/
  schema/            Zod: event model (20 types), quote, policy and audit models, shared value objects
  guardian/          the OSS policy + audit gateway (standalone; knows nothing of this server)
docs/                brief, playbook, plan, architecture, design, decisions
```

## Component diagram

```mermaid
flowchart TB
    human["Human<br/>types a brief, approves or denies,<br/>pays at the store"]

    subgraph web["apps/web (Next.js)"]
        house["House mode"]
        console["Console mode"]
    end

    subgraph server["apps/server (Hono, Node 22)"]
        subgraph pipeline["Agent pipeline: sequential, hand-rolled"]
            intent["Intent<br/>brief to structured request"]
            scout["Scout<br/>live search agent"]
            analyst["Analyst<br/>choose or decline"]
            treasurer["Treasurer<br/>requests checkout"]
        end
        guardian["Guardian<br/>re-fetches the price, runs 7 checks<br/>(packages/guardian)"]
        concierge["Concierge<br/>human approval"]
        handoff["Human ending<br/>store checkout link"]
        merchant["Sandbox ending<br/>our ACP merchant"]
        emitter["Event emitter<br/>validate, persist, stream"]
    end

    db[("SQLite<br/>runs, events, audit records,<br/>sandbox sessions<br/>no product catalogue")]

    subgraph external["External surfaces"]
        shopify["Shopify Global Catalog<br/>live search across stores"]
        webpages["Open web<br/>web_search, then the page's JSON-LD"]
        stores["The store's own checkout"]
        stripe["Stripe test mode"]
        anthropic["Anthropic API"]
        langfuse["Langfuse<br/>dev-side tracing"]
    end

    human -->|"brief + mode"| intent
    intent -->|"Intent"| scout
    scout <-->|"live search"| shopify
    scout <-->|"live search"| webpages
    scout -->|"quotes"| analyst
    analyst -->|"quote_id"| treasurer
    treasurer -->|"quote_id + quantity"| guardian
    guardian <-->|"re-quote"| shopify
    guardian <-->|"re-quote"| webpages
    guardian -->|"needs approval"| concierge
    concierge <-->|"approve or deny"| human
    concierge -->|"approved: check again"| guardian
    guardian -->|"allow, human run"| handoff
    guardian -->|"allow, sandbox run"| merchant
    handoff -->|"link"| human
    human -->|"reviews and pays"| stores
    merchant --> stripe

    pipeline --> anthropic
    pipeline -.-> langfuse
    pipeline --> emitter
    guardian --> emitter
    concierge --> emitter
    handoff --> emitter
    merchant --> emitter
    emitter --> db
    emitter -->|"SSE"| house
    emitter -->|"SSE"| console
```

`packages/schema` is left out to keep the picture readable: it defines every
type that crosses an arrow inside the server, and every event on the stream.

## How data moves between agents

Agents never message each other. The orchestrator (`agents/run.ts`) calls them
in order, and each reads what the previous one left behind.

Three rules, all in place except that `RunState` still lives in server memory
with events written alongside, rather than being rebuilt from them (rule 2):

1. **Our code writes prices; models only refer to them.** A source response is
   parsed by code into a `Quote` with a `quote_id`. The Analyst and Treasurer
   read quotes but hand back only the `quote_id`, so no model can invent or
   alter a price.
2. **The event log comes first.** Scout's nominated quotes are persisted as
   events before the Analyst runs. `RunState` is a view rebuilt from the log, so
   a restart or a long approval wait loses nothing after that point. A run
   interrupted while Scout is still searching is marked failed.
3. **A quote belongs to one run.** It is evidence of what that run saw. It is
   never searched, refreshed, or reused by another run.

| Step | Reads | Hands on |
|---|---|---|
| Intent | the brief, and any saved preferences | item, constraints, preferences, budget, and new or second-hand if either was asked for |
| Scout | the intent; live sources | nominated quotes |
| Analyst | the intent; the quotes | one `quote_id`, or a decline |
| Treasurer | the chosen quote | a checkout request: `quote_id` + quantity |
| Guardian | the request; the original quote; **a fresh quote** | allow, deny, or needs approval |
| Ending | the approved request | a checkout link, or a sandbox order |

## Two endings, chosen when the run starts

| Mode | What happens after `allow` | How the run ends |
|---|---|---|
| `human` | We return the store's own checkout link (or product page, for a web find). The human reviews and pays there | `handed_off`. We never claim it was paid |
| `sandbox` | The approved quote goes through our ACP merchant and Stripe test mode. No real order exists | `purchased`, marked as sandbox |

Before either ending, our code reads the chosen item's price on the shop's own
page and records it as `treasurer.store_checked`. In `human` mode any difference,
or a page we couldn't read, is shown beside the link. In a `sandbox` run there is
nobody to show it to, so the Guardian refuses if the price or currency differs
(`stale_quote_guard`), and the refusal is in the audit record.

Both pass through the same Guardian. The amount it checks is the item price;
in `human` mode the store sets shipping, tax and the final total at its own
checkout, and the UI must say so.

## Implementation status

What exists today (W4). See `docs/plan.md` for the schedule.

| Component | Status | Where |
|---|---|---|
| Event schema (20 events, `Quote`, `Policy`, `AuditRecord`, run mode) | ✅ built | `packages/schema` |
| Agent pipeline (Intent → Scout → Analyst → Treasurer) | ✅ built, live end to end | `apps/server/src/agents` |
| Analyst decline path | ✅ built, verified live | `apps/server/src/agents` |
| ACP merchant endpoints (create/get/complete/cancel) | ✅ built (documented subset). Items are `quote_id`s, priced from the event log | `apps/server/src/acp` |
| Payment seam (fake + Stripe test mode) | ✅ built, Stripe verified live | `apps/server/src/payments` |
| Run event stream (persisted + replay) | ✅ built | `apps/server/src/agents/routes.ts` |
| Langfuse tracing + prompt management | ✅ built (committed fallbacks) | `apps/server/src/observability`, `src/prompts` |
| Plain live event log (web) | ✅ built | `apps/web/app/runs` |
| Live Scout, quotes passed by id | ✅ built; Shopify and web-search paths both verified live | `apps/server/src/agents/tools/scout.ts`, `src/sources` |
| Two endings, and the check with the shop itself | ✅ built, both verified live | `apps/server/src/agents/tools`, `agents/store-check.ts` |
| Guardian gateway (7 checks + audit) | ✅ built and connected to both endings; `allow` verified live in a `human` run. Its refusals are covered by tests, not yet seen live | `packages/guardian`, `apps/server/src/agents/guard.ts`, `src/guardian` |
| Console renderer | ⬜ W5 | `apps/web` |
| House renderer (SVG) | First version (2026-12-29) | `apps/web` |
| Concierge approvals | ✅ W7 | `apps/server/src/agents/answer.ts` |
| Issuing card rail | ⬜ W7 | — |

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

## Event flow (one run, target)

Every event shares the envelope `{ run_id, seq, ts, actor, type, payload }` and
is validated against `packages/schema` before it reaches the stream, the DB, or
either renderer. Items marked **new** or **changed** came with W3b's
schema.

1. `run.created` (system) — the brief, region and currency. **Changed:** plus `mode` (`human` or `sandbox`), and `shopper`: saved preferences, or null; and `exercise`: set when the run is staged.
2. `brief.parsed` (system) — free text → structured `Intent`.
3. `scout.source_queried` (scout) — one per live search or page read, with the real source type and result count.
4. `scout.candidate_added` (scout) — one per nominated candidate. **Changed:** carries the full `Quote`.
5. `analyst.shortlisted` (analyst) — scored candidates against weighted criteria.
6. `analyst.decided` (analyst) — the chosen `quote_id`, the rationale, a `caveat` (what to know before paying, or null), and every rejected alternative with a reason.
7. `treasurer.store_checked` (treasurer) — **new:** the quote against what the shop itself says.
8. `guardian.requoted` (guardian) — **new:** the price and availability fetched again, next to the original.
9. `guardian.evaluated` (guardian) — all seven verdicts and the combined decision.
10. The ending:
   - `human`: `treasurer.checkout_handed_off` (treasurer) — **new:** the store link and the approved item amount.
   - `sandbox`: `treasurer.checkout_created`, then `treasurer.payment_authorized`. **Changed:** carries both the order id and the processor's payment id.
11. `run.completed` (system) — **changed:** outcome `handed_off` or `purchased`, with the product and amount from step 10, not from the Analyst's choice.

**Decline.** When nothing is worth buying, step 6 is `analyst.declined` with a
reason for every candidate, then `run.blocked` with
`blocked_by: "no_suitable_candidate"`. The Treasurer never runs. Scout finding
nothing ends the same way, straight after step 3.

**Escalation.** On `needs_approval` the run pauses after step 9 and emits
`approval.requested` (concierge), then `approval.granted` or `approval.denied`
(human). A grant returns to step 8: time has passed, so the price is fetched
and checked again before anything is released.

**Deny.** Goes straight to `run.blocked` with the tripped rule recorded. The model
gets no second try, or it could keep asking until it found the limit. With
no `APPROVER_PASSCODE` set, `needs_approval` ends the same way, because nobody can be
asked. How waiting and answering work is in [`approvals.md`](approvals.md).

## How a payment tool gets its permission

`agents/guard.ts` wraps every payment tool. The Treasurer can't tell.

| | `create_checkout_session` | `complete_checkout_session` | `hand_off_checkout` |
|---|---|---|---|
| Asks the Guardian (`evaluate`) | ✓ | | ✓ |
| Uses the permission up (`redeem`) | | ✓ | ✓ |
| Records how it ended (`settle`) | if it fails | ✓ | ✓ |

- **There is no way around it.** `runTreasurer` only accepts wrapped tools, so
  forgetting is a type error; and a tool reads its amount from the permission, so
  without one there is nothing to pay.
- **One amount throughout.** The merchant charges today's price as the Guardian
  logged it, and the Stripe token is limited to that amount.
- **"Declined" and "no answer" are different.** A decline gives the money back to
  the budget. If we never heard back it stays counted as spent, and nobody retries.
- **SQLite refuses edits and deletes** on the audit table, through triggers.

## Guardian evaluation sequence

Every checkout request, in either mode, passes through the Guardian in a fixed
order. Before the checks run, the request is matched against the Analyst's
decision: a `quote_id` that was not the one chosen is refused outright.

1. **Receive and re-quote** — take the proposed action and fetch the same item's price and availability again from its source. If the source can't be reached, the stale-quote guard fails: no fresh price, no checkout.
2. **Run all seven checks** against it: per-transaction cap · session budget · velocity limit · merchant allowlist · category rules · tiered approval threshold (auto/notify/require-human) · stale-quote guard. The first six are the commodity spend controls; the stale-quote guard (block if price/availability moved >X% since Scout's quote) is the differentiator, and with live sources it does real work. A merchant that isn't on the allowlist needs approval rather than being denied, because live search will keep finding new ones.
3. **Combine** the individual verdicts into one decision: `allow`, `deny`, or `needs_approval`.
4. **Escalate if `needs_approval`** — pause the run and hand off to the Concierge (dashboard queue now; ElevenLabs voice call in W10).
5. **Write the record** — every rule checked, each individual verdict, the rule version, and the final outcome, as an append-only audit record.
6. **Emit `guardian.evaluated`** — the one event both the console (verdict table) and the house (the door opens, or the Guardian refuses to open it) render from.

The record is complete by construction: all seven rules appear in every
evaluation, using `not_applicable` when a rule had nothing to say, so the audit
trail never has to explain a silent gap.
