# Open House

**AI agents shop for you, in plain sight.** You see every step they take, the
reason for every choice, and every check made before money can move.

Each step is written down as one typed event, and everything on screen is drawn
from those events: a playful **dollhouse** where the agents act the run out, a
strip of six steps you can open to see the evidence, and a plain log. A
policy-and-audit gateway (the *Guardian*) has the last word on every purchase.

> **Status: early build.** Working today: agents that search live shops, the
> Guardian in front of every checkout, a person's approval when it isn't sure,
> practice purchases on Stripe test mode, the dollhouse, a downloadable record of
> each run, and a [trick shop](apps/server/src/exercises/trick-shop.ts) that tries
> to fool the agents. **Next:** the full audit console, then a hosted demo.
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

All of this works today, except the full console.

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

Scout searches live on every run, through
[Shopify's Global Catalog](https://shopify.dev/docs/agents/catalog/global-catalog)
and open-web search. Prices belong to the run that saw them; there is no
stored catalogue.

The rule is **machine-published data only** — catalog APIs, public
JSON and schema.org data. Never scraping human-facing HTML, never working around
robots.txt.

## The Guardian's seven controls

| # | Control | What it does |
|---|---|---|
| 1 | Per-transaction cap | Block a single purchase above a limit |
| 2 | Session budget | Block once cumulative spend for a run exceeds its budget |
| 3 | Velocity limit | Block too-many-purchases-too-fast |
| 4 | Merchant allowlist | A shop not on the list is flagged when a human pays, and needs approval when an agent does |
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
  web/         Next.js: dollhouse, step strip and log (console planned)
packages/
  schema/      Zod: the event model, quotes, shared value objects
  guardian/    the OSS policy + audit gateway (standalone)
docs/          brief · playbook · plan · architecture · design · decisions
```

## Quickstart

Requires **Node 22** and **pnpm**.

```bash
pnpm install

# set up the local database (SQLite)
pnpm --filter @openhouse/server db:migrate

# run everything (server + web)
pnpm dev
```

The server listens on `http://localhost:3001` by default (`PORT` to override).
Both servers accept connections from this computer only; `.env.example` says how to
change that.

### Try a run

Runs need an `ANTHROPIC_API_KEY` in `.env`, and each costs a few pence. Set
`APPROVER_PASSCODE` too, or a purchase that needs a person's yes just stops. Start one
at `http://localhost:3000`, or from the command line:

```bash
# ends with the shop's own checkout link; nothing is bought
pnpm --filter @openhouse/server run:brief "a stovetop kettle under £40" uk

# ends with a test purchase; no real order exists
pnpm --filter @openhouse/server run:brief "a stovetop kettle under £40" uk --sandbox
```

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
| `OPENHOUSE_AGENT_PROFILE_URL` | Your public agent profile for Shopify; empty uses their development example |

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
