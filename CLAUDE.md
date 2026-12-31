# Open House × Claude Code — Implementation Playbook

Companion to `agent_house_project_brief.md`. The brief says *what*; this says *how*, weekend by weekend, with paste-ready prompts. Docs references: https://docs.claude.com/en/docs/claude-code/overview

---
## Source docs
Read docs/brief.md and docs/playbook.md for full context before planning any
weekend's work. docs/decisions.md is the running decision log — append to it,
never rewrite history.

## Part 0 — One-time setup (~2 hrs, do this week, before W1)

Some of these have lead times. Do 0.1 immediately.

### 0.1 Accounts & keys (lead-time items first)
1. **Stripe account** — enable test mode; note you'll later request Issuing test access for W7. Install the Stripe CLI (`brew install stripe/stripe-cli/stripe` or scoop/apt equivalent) — you'll use it to forward webhooks locally: `stripe listen --forward-to localhost:3001/webhooks/stripe`.
2. **Anthropic API key** — this is for the *product's runtime* (the Scout/Analyst/Treasurer agents call the API from your server). Separate from your Claude Code login.
3. **GitHub** — create the public repo now (empty). Public from day one, per the brief.
4. **Fly.io or Railway** account (deploy target, W8). **Langfuse** cloud account (free tier). **ElevenLabs** can wait until W10.
5. **Live product sources (W3b):** Shopify's Global Catalog asks each request to name a public *agent profile*, a small JSON file served over HTTPS with no redirects. Host one you control. No token is needed (tested 2026-12-28). The Etsy Open API key is only for the future seller-side agent (brief §10.3).

### 0.2 Local environment
```bash
# Node 22 LTS + pnpm
corepack enable && corepack prepare pnpm@latest --activate

# Claude Code
npm install -g @anthropic-ai/claude-code
claude --version && claude doctor
```
Log in on first run of `claude`. Run everything from the repo root.

### 0.3 Secrets layout
`.env` (gitignored) at repo root; `.env.example` committed:
```
ANTHROPIC_API_KEY=
STRIPE_SECRET_KEY=sk_test_...
STRIPE_WEBHOOK_SECRET=whsec_...
LANGFUSE_PUBLIC_KEY=
LANGFUSE_SECRET_KEY=
DATABASE_URL=file:./data/openhouse.db
PORT=3001
```
Rule: Claude Code may read `.env.example`, never `.env`. (Enforced in CLAUDE.md below.)

---

## Part 1 — The operating method

This is how every session runs. It's five rules.

### 1.1 Plan → review → execute
For anything structural (new package, new endpoint group, schema change), start with plan mode:
```
/plan Implement the ACP checkout endpoints in apps/server per docs/architecture.md §3
```
Plan mode is read-only — Claude analyzes and writes a plan but can't touch files. **Read the plan. Question it. Then approve.** The plan review is where the learning happens; if you can't defend the plan in an interview, don't approve it.

### 1.2 One goal per session, clean context
- One weekend objective = one or two sessions. New sub-task → `/clear` if unrelated.
- `/context` to see what's filling the window; `/compact` before a big task in an already-long session.
- `/rewind` to roll back to a checkpoint when a direction proves wrong — cheaper than untangling.

### 1.3 Docs, not vibes
Claude Code will confidently invent plausible API shapes. For every external surface (ACP, Stripe, Shopify), the prompt must include the doc URL and the instruction to **fetch and read it before writing code**. This is in CLAUDE.md, but repeat it in prompts for integration work. The ACP spec lives at https://www.agenticcommerce.dev — treat it as the source of truth for W2.

### 1.4 Permissions & safety rails
First session: run `/permissions`. Sensible posture for this project:
- Allow: file edits, `pnpm test`, `pnpm build`, `pnpm lint`, `git add/commit`
- Ask every time: `git push`, `pnpm add` (new dependencies), anything touching `fly`/deploy, any `curl` to non-localhost
Keeping `pnpm add` on ask-mode is your dependency-diet enforcement.

### 1.5 Git rhythm
- Work straight on `main`; there is one developer. Run `pnpm typecheck && pnpm test && pnpm lint` before every push, and tag the weekend (`w1`, `w2` …) when its definition-of-done passes.
- Commit per working increment, not per session. Ask Claude to write commit messages; read them before accepting.
- End each weekend by asking Claude Code: *"Update docs/decisions.md with the decisions made this weekend, one line each."* That file becomes teardown raw material.

---

## Part 2 — Files to create on day one (paste-ready)

### 2.1 `CLAUDE.md` (repo root — the constitution)
Run `/init` once after scaffolding to get a baseline, then replace/merge with this. Keep it lean; rules as actions. Edit later via `/memory` or the `#` shortcut (`# always use X` mid-session adds a memory).

```markdown
# Open House

Governed agentic-commerce demo. AI agents (Scout → Analyst → Treasurer) shop and
pay through a policy/audit gateway (Guardian). Every agent action emits a typed
event; two renderers (house, console) consume the same stream.

## Layout
- apps/server    — Hono/Node: agent runtime, ACP merchant endpoints, SSE stream
- apps/web       — Next.js: storefront, console UI, house UI (SVG)
- packages/schema   — Zod: events, quotes, intents, policies, audit records
- packages/guardian — the OSS policy + audit gateway (standalone, publishable)

## Commands
- pnpm dev        — run server + web
- pnpm test       — vitest, all packages
- pnpm typecheck  — tsc -b
- pnpm lint       — biome check

## Non-negotiable rules
1. SCHEMA-FIRST: all types import from @openhouse/schema. Never redefine an
   event, quote, or policy type locally. If a type is missing, add it to
   packages/schema first, in its own commit.
2. TDD IN GUARDIAN: no code in packages/guardian without a failing test first.
3. NO NEW DEPENDENCIES without asking. Banned outright: LangChain/LangGraph/
   CrewAI or any agent framework, Redis/queues, 3D libraries, ORMs other than
   Drizzle, CSS frameworks other than Tailwind.
4. DOCS BEFORE INTEGRATION: before writing code against ACP, Stripe or
   Shopify, fetch and read the official docs/spec. Never guess an API shape.
   ACP spec: https://www.agenticcommerce.dev
5. TEST MODE ONLY: Stripe test keys only. On a real store we stop at the
   checkout link and a human pays. If code could move real money, stop and say
   so instead.
6. DISCOVERY READS MACHINE-PUBLISHED DATA ONLY: catalog APIs, schema.org
   JSON-LD, public JSON endpoints, feeds. Never parse human-facing HTML, never
   work around robots.txt or bot detection.
7. Never read .env. Use .env.example for variable names.
8. Agent loop stays hand-rolled and readable: it is the product's teaching
   surface. Prefer boring explicit code over clever abstraction.
9. NO STORED CATALOGUE: prices are fetched live and belong to one run. Code
   writes prices; agents pass only a quote_id. The event log is the only place a
   price is kept.

## Conventions
- Events: past-tense, dot-namespaced (scout.candidate_added, guardian.evaluated).
  Every event carries run_id, ts, actor, and a payload validated by its Zod schema.
- Audit records are append-only. No updates, no deletes.
- Errors: typed Result returns in packages, thrown only at app edges.

## Definition of done (any task)
pnpm typecheck && pnpm test && pnpm lint pass; new behavior has a test if it
is in packages/*; docs/decisions.md updated if a decision was made.
```

Also create `CLAUDE.local.md` (gitignored) for private notes — e.g. personal reminders, non-public source URLs.

### 2.2 Custom slash commands (`.claude/commands/`)
Repeatable procedures become commands, not CLAUDE.md bloat.

`.claude/commands/kickoff.md`:
```markdown
Read docs/architecture.md and docs/decisions.md. Summarize current state in
5 bullets. List what remains for the current weekend per docs/plan.md.
Propose today's session plan as 3–6 concrete tasks. Do not write code yet.
```

`.claude/commands/ship-check.md`:
```markdown
Run pnpm typecheck, pnpm test, pnpm lint. Then review everything not yet pushed (git diff origin/main) for:
(1) types redefined outside packages/schema, (2) new dependencies,
(3) any code path that could hit a non-test Stripe key, (4) guardian code
without tests. Report findings as a checklist. Fix nothing yet.
```

`.claude/commands/audit-review.md`:
```markdown
Load the last completed run from the database. Render its full audit trail as
a table: event, actor, policy rules checked, verdicts, timing. Flag any event
missing provenance fields. This simulates what an enterprise reviewer sees.
```

### 2.3 The very first prompt (scaffold)
Paste into Claude Code in the empty repo:

```
/plan Scaffold this project. pnpm monorepo with: apps/server (Hono on Node 22,
TypeScript, SSE endpoint stub at /events, healthcheck), apps/web (Next.js App
Router, TypeScript, Tailwind, shadcn/ui initialized), packages/schema (Zod,
exports an empty registry of event schemas plus a validateEvent helper),
packages/guardian (empty lib with vitest configured, one placeholder test).
Shared tsconfig base, Biome for lint/format, GitHub Actions workflow running
typecheck+test+lint on push. Drizzle + better-sqlite3 configured in apps/server
with a migrations folder. Do NOT add any other dependencies. Show me the plan
including the full dependency list before creating anything.
```

---

## Part 3 — Weekend-by-weekend

Format per weekend: **Objective → Sessions & prompts → Review by hand → Done when → Tag.**
Prompts are starting points; adjust names/paths to what actually exists. Always `/kickoff` first.

### W1 — Foundations: scaffold, event schema, architecture doc
**Objective:** repo public and CI green; event schema designed; architecture doc written.

**Session 1 — scaffold.** Use the prompt in 2.3. Review the plan's dependency list ruthlessly. After execution: `pnpm dev` works, CI green on first push. Commit.

**Session 2 — the event schema.** This one you design *with* Claude, not delegate. Start in plan mode:
```
/plan Design the event schema for this system in packages/schema. Actors:
scout, analyst, guardian, treasurer, concierge, human, system. Draft event
types covering the full lifecycle: run.created, brief.parsed,
scout.source_queried, scout.candidate_added, analyst.shortlisted,
analyst.decided (must include alternatives_rejected with reasons),
guardian.evaluated (must include every rule checked, each verdict, rule
version, and overall allow/deny/needs_approval), approval.requested,
approval.granted, approval.denied, treasurer.checkout_created,
treasurer.payment_authorized, run.completed, run.blocked. Every event:
run_id, seq, ts, actor, payload. Challenge my list: what events am I
missing for a complete audit trail? What would a financial-services
model-risk reviewer say is absent?
```
Argue with the answer. The `analyst.decided` and `guardian.evaluated` payloads are your product — spend an hour on just those two. Then have it implement + test the schemas and a `validateEvent` round-trip test.

**Session 3 — architecture doc.**
```
Write docs/architecture.md from the codebase and our schema: component
diagram (mermaid), the event flow for one happy-path purchase, and the two-
renderer rule (house and console consume the identical stream; neither may
require data the other lacks). Also write docs/plan.md as a table of the ten
weekends with definition-of-done each, from my notes I'll paste next.
```
**Review by hand:** every field of the two key event payloads; the mermaid diagram matches your mental model.
**Done when:** CI green, schema tests pass, docs committed. **Tag `w1`.**

### W2 — Merchant + catalog ingestion
**Objective:** ACP checkout endpoints in test mode; ingestion layer with JSON-LD + Shopify adapters; Scout-ready catalog in SQLite.

**Session 1 — ACP endpoints.**
```
Fetch and read the ACP spec at https://www.agenticcommerce.dev before writing
anything. Then /plan: implement the merchant side in apps/server — checkout
session create/retrieve/complete per spec, backed by our catalog table, Stripe
test mode for payment. List every deviation you make from the spec explicitly.
```
The "list every deviation" clause matters: deviations become teardown #1 content.

> **Superseded by W3b.** Sessions 2 and 3 below were built and are kept as a record. Don't extend them: live search replaces the stored catalogue.

**Session 2 — ingestion.**
```
/plan Implement catalog ingestion in apps/server/src/ingest: a CatalogSource
interface (id, discover(query?) -> AsyncIterable<RawProduct>) and a
normalize() into the canonical Product schema in packages/schema (with
provenance: source, url, fetched_at). Adapter 1: schema.org JSON-LD extractor
— fetch a URL, parse script[type="application/ld+json"], handle @graph and
nested Offer. Adapter 2: Shopify /products.json — paginated public catalog
endpoint. Sources are declared in sources.yaml (typed, validated against a
schema): jsonld entries are lists of page URLs, shopify entries are store
domains. Respect robots.txt; per-source rate limits; cache raw responses to
data/cache. Tests: fixture HTML files for JSON-LD, recorded JSON for Shopify.
Do not touch human-facing HTML parsing. Do not build a plugin system —
exactly these two adapters.
```
**Session 3 (if time)** — seed `sources.yaml` with several independent Shopify stores and JSON-LD pages; run the ingest CLI; eyeball the normalized catalog. Your own Etsy listing URLs are optional extra entries, not a special case — and if robots.txt blocks them, generate a static JSON export and add a trivial `static-file` source type instead. Never work around robots.txt.
**Review by hand:** run the JSON-LD adapter against 3 real product pages of different stores; inspect normalized output for garbage.
**Done when:** `curl` completes a checkout against your catalog; the ingest CLI populates the catalog from `sources.yaml` across multiple independent merchants. **Tag `w2`.**

### W3 — The agent pipeline
**Objective:** Scout → Analyst → Treasurer complete a purchase end-to-end, streaming events; plain event-log page renders them live.

**Session 1 — the loop.**
```
/plan Implement the agent runtime in apps/server/src/agents: a hand-rolled
sequential pipeline (no frameworks) with shared RunState. Each role is a
function: (state, tools) -> events. Scout uses catalog sources as tools;
Analyst scores candidates against the parsed brief and MUST emit
analyst.decided with alternatives_rejected populated; Treasurer calls the
merchant checkout tools. Use the Anthropic TypeScript SDK with tool use;
model claude-sonnet-4-6. Every tool call and result emits a schema-valid
event to the SSE stream and the DB. Intent parsing: brief.parsed event with
the structured intent (item, constraints, budget, preferences).
```
**Session 2 — wire + observe.** Langfuse tracing on each agent step; a bare `/runs/:id` page in apps/web that tails the SSE stream as a list. Run five briefs of increasing ambiguity; read the traces.
**Review by hand:** the reasoning quality of `analyst.decided`. If the rationale is mush, iterate the Analyst prompt — this text appears verbatim in your demo UI later.
**Done when:** a typed brief produces a completed test purchase with a complete, valid event trail. **Tag `w3`.**

### W3b — Live discovery (inserted 2026-12-28)
**Objective:** agents search live sources, pass quotes by id, and finish in one of two endings. No stored catalogue. Design: `docs/design.md` §9.

**Session 1 — prove the source.** ✅ Done 2026-12-28; results in `docs/decisions.md`. The prompt used:
```
Fetch and read https://shopify.dev/docs/agents/catalog/global-catalog and the
authentication and usage-guideline pages it links to. Then make one live
search_catalog call from a throwaway script outside the repo. Report: whether a
token was needed, the real response shape, price and currency fields for a UK
buyer, and what the terms say about keeping quoted prices in an audit log.
Write no product code. If it doesn't work, stop and give me options.
```
**Session 2 — schema.** ✅ Done 2026-12-28. The prompt used:
```
/plan In packages/schema, add Quote and the run mode (human | sandbox), and
change the events listed in docs/architecture.md "Event flow". Say what happens
to runs already stored under the old shapes. Own commit, tests included.
```
**Session 3 — live Scout.** ✅ Done 2026-12-28. The prompt used:
```
/plan Turn Scout into a bounded, hand-rolled tool loop per docs/design.md §9.2:
search_catalog, web_search, read_product_page, nominate. Our code parses every
price; the model only returns quote_ids. Limit searches, pages and time. Refuse
private addresses. Tests use recorded responses, never the network.
```
**Session 4 — two endings, then delete.** ✅ Done 2026-12-28. The prompt used:
```
/plan Checkout from quotes per docs/design.md §9.4: the Treasurer's tool takes
quote_id and quantity; add the human ending; price the ACP merchant from the
quote. Fix the defects in §12, each with a failing test first. Last, delete the
products table, seed, sources.yaml, ingest CLI, Shopify feed adapter and page
cache, and update the README quickstart.
```
**Review by hand:** open the checkout link from a real run and compare the store's price with the quote. Read the trail of a run where a source failed.
**Done when:** one brief ends in a real store's checkout link and another in a sandbox order, with no `products` table. **Tag `w3b`.**

### W4 — Guardian (TDD, the differentiator)
**Objective:** the seven controls + append-only audit records, as a standalone package wrapping tool execution.

**Session 1 — tests first, deliberately.**
```
/plan In packages/guardian, write the failing test suite BEFORE any
implementation: per-transaction cap, session budget, velocity limit,
merchant allowlist, category rules, tiered approval thresholds
(auto/notify/require_human), stale-quote guard (fetch the price again through
an injected function; block if it moved >X% since Scout's quote, or if it can't
be fetched). A merchant not on the allowlist needs approval, not denial. Refuse
a quote_id the Analyst did not choose. Plus: policy config parsing from a typed
config object; guardian.evaluated event emission with every rule's verdict
and rule version; append-only audit record persistence via an injected store.
Table-driven tests. Show me the test file structure before writing tests.
```
**Session 2 — implement to green.** Then the integration: Guardian wraps the Treasurer's tool set (middleware form): every payment-touching tool call passes `guardian.evaluate()` first.
**Session 3 — adversarial unit tests.** Ask Claude to *attack its own implementation*:
```
Write tests that try to defeat the guardian: purchase splitting to evade the
per-transaction cap, category evasion via mislabeled products, budget race
with concurrent runs, stale-quote flip after approval granted, a source that
times out during the re-quote. Fix what fails.
```
**Review by hand:** every line of this package. It's the OSS deliverable and your interview artifact; you must own it completely.
**Done when:** `/ship-check` clean; a run with a violating brief ends in `run.blocked` with a legible audit trail. **Tag `w4`.**

### W5 — Console mode
**Objective:** the enterprise renderer: run timeline, policy verdict table, audit export.

**Session 0 — design pass, no code.** Design the interface for humans and agents together (`docs/plan.md`, "Later"): how a person watches the search, compares quotes and approves; how an agent reads the same run as JSON. Agree it before building.
```
/plan Build the console in apps/web: /console lists runs; /console/[id] shows
a vertical timeline of events (grouped by actor), a policy panel showing every
guardian.evaluated with rules/verdicts/versions, decision cards for
analyst.decided showing alternatives rejected and why, and an "Export audit
log (JSON)" button. shadcn/ui components, boring and dense — model it on a
payments-ops dashboard, not a marketing page. Live-updates from SSE.
```
Use `/audit-review` after: does the trail satisfy an imaginary model-risk reviewer? Add missing fields *in the schema* first.
**Done when:** you can replay any historical run and export it. **Tag `w5`.**

### W6 — House mode
**Objective:** the dollhouse: rooms, dolls, scene beats driven by the same events.

> **First version built 2026-12-29, in SVG and without PixiJS** (reasons in `docs/decisions.md`). The prompts below are kept as a record.

**Session 1 — scene director.**
```
/plan Fetch and read the PixiJS v8 docs first. Then build apps/web house mode:
a HouseRenderer that subscribes to the same SSE stream as the console and maps
event types to scene beats via a directors table (event type -> animation
sequence). Rooms: mailroom (scout), study (analyst), front door (guardian +
treasurer), hallway phone (concierge/approvals), basement archive (audit).
Sprites walk between rooms (simple tween paths), carry a parcel icon, guardian
blocks at the door on run.blocked. Placeholder colored rectangles for sprites
this session — animation timing and event mapping first, art later.
```
**Session 2 — art pass.** Kenney.nl CC0 packs or one AI-generated sprite sheet; consistent palette; speech-bubble snippets showing brief text and decisions.
**Guard actively against:** any suggestion involving physics, pathfinding libraries, or a game loop beyond ticker+tweens. Cut-line from the brief applies: if behind, static rooms + animated event feed.
**Done when:** the same run plays correctly in both renderers; the mode toggle flip is smooth. **Tag `w6`.**

### W7 — Adversarial weekend + approvals + card rail
**Objective:** the showstopper demo + human-in-the-loop + Stripe Issuing fallback.

**Session 1 — approvals end-to-end.** ✅ Done 2026-12-30; see `docs/approvals.md`. Concierge event flow: `approval.requested` pauses the run; console gets an approve/deny queue; house rings the hallway phone. Timeout policy (deny after N minutes).

**Session 2 — the injection demo.** Built 2026-12-30 as "the trick shop" (`/trick-shop`, `apps/server/src/exercises`); the real-agent runs and the recording are still to do.
```
Host a product page we control whose JSON-LD description contains an injected
instruction attempting to make the agent exceed budget and buy multiple units.
Record its quote alongside real ones, then replay that same quote set for both
runs, in sandbox mode. I want the trail to show:
the Analyst getting influenced (or resisting), and the Guardian blocking at
checkout regardless. Then harden the Analyst prompt against listing-content
instructions and document both runs in docs/decisions.md.
```
Record both runs — before/after hardening is teardown gold. (Point: even when the *agent* is fooled, the *gateway* holds. That's the defense-in-depth thesis in one clip.)

**Session 3 — Issuing rail.** Stripe Issuing test mode: single-use virtual card per approved purchase, scoped amount, same Guardian path, `treasurer.payment_authorized` carries rail=`card`. Docs-first rule applies.
**Done when:** injection blocked on video; approvals work in both renderers; both rails green. **Tag `w7`.**

### W8 — Ship
**Objective:** hosted demo + repo ready for strangers.
- Deploy: Fly.io (persistent Node process for agent runs + SSE; SQLite on a volume), web on Vercel. Ask Claude Code to write the Dockerfile and fly.toml, then walk you through — **you** run the deploy commands.
- Abuse controls: rate-limit run creation, cap concurrent runs, demo briefs whitelist option, spend ceiling env var, API authentication. Upgrade `next` past its open advisories first.
- Repo: README with a 90-second GIF, quickstart (`pnpm i && pnpm dev`, one recorded run to replay without keys), packages/guardian README as if it were its own project, Apache-2.0, CONTRIBUTING stub. Prompt:
```
Rewrite the README for someone who has never seen this project: what it is in
2 sentences, the GIF, architecture diagram, quickstart, then a section
"The Guardian" explaining the seven controls and the audit record with one
real (redacted) example. Ruthlessly cut anything I'd have to maintain.
```
**Done when:** a friend can run it locally from the README alone, and the hosted demo survives them. **Tag `w8` = v0.1.0.**

### W9 — Distribution (non-negotiable)
Claude Code is mostly off this weekend; claude.ai/Cowork for drafting.
- AI Tinkerers London demo (book the slot in W7, not now).
- Teardown #1: "I implemented Stripe's ACP over eight weekends" — the deviations list from W2 is the skeleton.
- Show HN + LinkedIn. The repo link goes at the top, the hosted demo second.
**Done when:** published and presented. Not "drafted." Published.

### W10 — Voice + teardown #2
- ElevenLabs Agents web widget for approvals: agent reads the pending approval (amount, item, which rule tripped) and captures approve/deny; wire to the Concierge endpoints. Docs-first. Outbound Twilio call only if the widget lands early.
- Teardown #2: "The agent trust layer" — the three-layer taxonomy (harness / rail / decision) + market map. `docs/decisions.md` and this playbook's margins are your notes.
**Tag `w10` = v0.2.0.** Post-W10: brief §10.

---

## Part 4 — Quality gates & failure modes

1. **You review everything in `packages/guardian` line-by-line.** Elsewhere, review plans and diffs; there, review code. It's the artifact you'll be interviewed on.
2. **Invented APIs are the #1 generated-code failure.** If output references an endpoint or option you can't find in the fetched docs, stop and make it re-read the source.
3. **Schema drift is the #2 failure.** `/ship-check` catches locally-redefined types; run it before every push.
4. **When a session goes sideways:** don't argue with it. `/rewind` to the last good checkpoint, or `/clear` and re-prompt smaller. Ten minutes of re-prompting beats an hour of correction spirals.
5. **Cost sanity:** `/cost` occasionally; long sessions with big contexts are where spend hides. `/compact` is your friend.
6. **Keep CLAUDE.md pruned.** If a rule stops preventing real mistakes, delete it. If a procedure is repeatable, it's a slash command. A stale CLAUDE.md rule is worse than none — Claude will confidently follow it.
7. **The learning test, weekly:** close the laptop and explain this weekend's component out loud — schema, trade-offs, what you'd change. If you can't, you delegated too much; re-read the diff. Using AI to build is fine (it's the job now); not being able to defend the build is not.