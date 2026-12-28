# Open House

**A governed agentic-commerce demo.** AI agents shop and pay on your behalf —
but every action passes through a policy-and-audit gateway (the *Guardian*), and
every step is emitted as one typed event that drives two synchronized views: a
playful **dollhouse** and an enterprise **audit console**.

> **Status: early build.** Working today: the typed event stream, the agent
> pipeline (Intent → Scout → Analyst → Treasurer), ACP checkout on Stripe test
> mode, and a plain live view of each run. **Next:** replacing the stored
> product catalogue with live search, then the Guardian, then the two views.
> See the [plan](docs/plan.md) and
> [what exists today](docs/architecture.md#implementation-status).

---

## Why this exists

Spend controls on agent payments — caps, velocity limits, allowlists — are
already commoditized inside the payment rails. The gap is **decision-layer
accountability**: a legible, auditable record of *why* an agent bought what it
bought, which policies were checked, and what a reviewer would need to sign off
on it. Open House is a working demo of that layer, built around three ideas:

1. **One event stream, two renderers.** Every agent action emits a single typed
   event. A charming dollhouse (for demos) and a dense audit console (for
   enterprises) render the *identical* stream — so the fun demo and the
   compliance artifact can never drift apart.
2. **The Guardian.** A standalone policy + audit gateway that wraps every
   payment-touching action: seven controls, a combined allow / deny /
   needs-approval verdict, and an append-only audit record. Even when the agent
   is fooled (e.g. by a prompt-injected product listing), the gateway holds.
3. **Real protocol, real rails.** The merchant side speaks the
   [Agentic Commerce Protocol](https://www.agenticcommerce.dev) and settles
   through Stripe (test mode). On a real store, the agents stop at the checkout
   link and a human pays.

## How it works

This is the target design; live search and the Guardian are not built yet.

```
Human brief
   │
   ▼
Scout ──────► Analyst ──────► Treasurer ──────► Guardian ──────► one of two endings
searches      picks one,      asks to           fetches the      human:   store checkout link
live stores   or declines     check out         price again,     sandbox: ACP + Stripe test
                                                runs 7 checks
   │             │               │                 │                 │
   └─────────────┴───────────────┴────────┬────────┴─────────────────┘
                                          ▼
              one typed event per step ► SQLite ► live stream ► House view + Console view
```

Agents never handle prices directly. Code records each live price as a *quote*,
and agents pass only its id, so a model can't invent or change what something
costs.

The agents are a **hand-rolled sequential loop** (no agent framework) so the
decision logic stays readable — it's the teaching surface of the project.
Full detail: [`docs/architecture.md`](docs/architecture.md) (the map) and
[`docs/design.md`](docs/design.md) (the technical design).

## Where the products come from

**Planned (next):** Scout searches live on every run, through
[Shopify's Global Catalog](https://shopify.dev/docs/agents/catalog/global-catalog)
and open-web search. Prices belong to the run that saw them; there is no stored
catalogue.

**Today:** Scout searches a local SQLite catalogue, filled from the stores in
`apps/server/sources.yaml`, with optional open-web discovery per run.

Either way the rule is **machine-published data only** — catalog APIs, public
JSON and schema.org data. Never scraping human-facing HTML, never working around
robots.txt.

## The Guardian's seven controls

| # | Control | What it does |
|---|---|---|
| 1 | Per-transaction cap | Block a single purchase above a limit |
| 2 | Session budget | Block once cumulative spend for a run exceeds its budget |
| 3 | Velocity limit | Block too-many-purchases-too-fast |
| 4 | Merchant allowlist | Merchants not on the list need human approval |
| 5 | Category rules | Allow/deny by product category |
| 6 | Tiered approval thresholds | auto / notify / require-human above set amounts |
| 7 | Stale-quote guard | Block if price/availability moved since Scout's quote |

Controls 1–6 are the commodity spend controls; #7 (stale-quote) is the
differentiator: the price is fetched again just before checkout. Every evaluation records **all seven** rules (with a per-rule
version and verdict) so the audit trail never has a silent gap.

## Repository layout

```
apps/
  server/      Hono API: ACP merchant endpoints, SSE stream, agent runtime
  web/         Next.js: live run view (console + dollhouse planned)
packages/
  schema/      Zod: the event model, product model, shared value objects
  guardian/    the OSS policy + audit gateway (standalone; not built yet)
docs/          brief · playbook · plan · architecture · design · decisions
```

## Quickstart

Requires **Node 22** and **pnpm**.

```bash
pnpm install

# set up the local database (SQLite) and seed a small demo catalog
pnpm --filter @openhouse/server db:migrate
pnpm --filter @openhouse/server db:seed

# run everything (server + web)
pnpm dev
```

The server listens on `http://localhost:3001` by default (`PORT` to override).

### Try the checkout flow

With the server running, drive an ACP checkout end to end:

```bash
# 1) create a checkout session for a catalog item
CS=$(curl -s -X POST localhost:3001/checkout_sessions \
  -H 'content-type: application/json' \
  -d '{"items":[{"id":"demo-kettle","quantity":2}]}')
echo "$CS"
CS_ID=$(echo "$CS" | python3 -c "import sys,json;print(json.load(sys.stdin)['id'])")

# 2) complete it with a shared payment token (fake handler in test mode)
curl -s -X POST "localhost:3001/checkout_sessions/$CS_ID/complete" \
  -H 'content-type: application/json' \
  -d '{"payment_data":{"instrument":{"type":"card",
       "credential":{"type":"spt","token":"spt_demo_123"}}}}'
```

You get back a `completed` session with a confirmed `order`.

## Configuration

Copy `.env.example` to `.env` (gitignored) and fill in what you need. Only test
keys are ever used — if code could move real money, it stops instead.

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | SQLite file (default `file:./data/openhouse.db`) |
| `PORT` | Server port (default `3001`) |
| `ANTHROPIC_API_KEY` | Agent reasoning (product runtime) |
| `STRIPE_SECRET_KEY` | Stripe **test** key for the ACP payment rail |
| `LANGFUSE_*` | Optional dev-side tracing |

## Development

```bash
pnpm typecheck    # tsc across all packages
pnpm test         # vitest, all packages
pnpm lint         # biome
pnpm format       # biome --write
```

**Definition of done for any change:** typecheck, test, and lint all pass; new
behavior in `packages/*` has a test; a decision worth keeping is logged in
[`docs/decisions.md`](docs/decisions.md).

## Documentation

| Doc | What it is |
|---|---|
| [`docs/brief.md`](docs/brief.md) | The rationale — *why* the project exists |
| [`docs/plan.md`](docs/plan.md) | The weekend-by-weekend schedule |
| [`docs/architecture.md`](docs/architecture.md) | The system map + implementation status |
| [`docs/design.md`](docs/design.md) | The detailed technical design (module, data, contracts) |
| [`docs/decisions.md`](docs/decisions.md) | Append-only decision log |

## License

Apache-2.0 (planned).
