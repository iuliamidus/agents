# Open House — Architecture

Governed agentic-commerce demo. AI agents shop and pay through a policy/audit
gateway; every action emits one typed event, and two renderers consume the
identical stream. This document is the map; `docs/brief.md` is the rationale and
`docs/plan.md` is the schedule.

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
        guardian["Guardian gateway<br/>6 controls + audit record<br/>(packages/guardian)"]
        merchant["ACP merchant endpoints<br/>checkout create / retrieve / complete"]
        ingest["Catalog ingestion<br/>CatalogSource adapters → Product"]
        emitter["Event emitter<br/>→ SSE /events stream"]
    end

    subgraph packages["Shared packages"]
        schema["packages/schema<br/>Zod: events, products, intents,<br/>policies, audit records"]
    end

    db[("SQLite + Drizzle<br/>catalog + append-only audit log")]

    subgraph external["External surfaces"]
        anthropic["Anthropic API<br/>(agent reasoning / tool use)"]
        stripe["Stripe test mode<br/>(ACP payment + Issuing card rail)"]
        sources["Catalog sources<br/>JSON-LD pages · Shopify products.json<br/>(Etsy listings as URLs)"]
        langfuse["Langfuse<br/>(dev-side tracing)"]
    end

    human -->|brief| scout
    scout --> analyst --> treasurer
    concierge -.->|approval request| human
    human -.->|approve / deny| concierge

    scout --> ingest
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
