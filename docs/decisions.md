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
