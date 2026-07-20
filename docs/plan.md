# Open House — 10-Weekend Plan

Transcribed from `docs/brief.md` §8 ("Revised weekend plan"). Each weekend is
10+ hrs. **Objective** = what gets built; **Definition of done** = the "ship
line" that closes the weekend. Tag each weekend `w1`…`w10` on merge to `main`.

| Wknd | Objective (build) | Definition of done (ship line) |
|---|---|---|
| 1 | Read ACP spec + Stripe agentic docs; **design the event schema first**; scaffold public repo; architecture doc | Repo public, schema committed |
| 2 | ACP merchant: checkout endpoints (test mode); catalog ingestion v1 — canonical Product schema + JSON-LD adapter + Shopify `products.json` adapter + `sources.yaml` (my Etsy listings included as plain URLs) | curl-able checkout; Scout shops my shop *and* arbitrary JSON-LD/Shopify sources through one generic path |
| 3 | Agent pipeline v1 (single agent → split into Scout/Analyst/Treasurer); thin end-to-end slice with plain event log | Agent completes a purchase, events streaming |
| 4 | **Guardian**: six controls + full audit record; package as standalone OSS module | Gateway blocks/allows/logs correctly |
| 5 | Console mode: timeline, verdicts, audit export | Credible enterprise view, demoable |
| 6 | House mode v1: rooms, sprites, event-driven scene beats | Characters act out a real run |
| 7 | Adversarial weekend + approval queue + virtual-card rail | The injection-blocked clip recorded |
| 8 | Ship: hosted demo (rate-limited), README, docs, licence | Anyone can try it |
| 9 | **Distribution (non-negotiable):** AI Tinkerers London demo; teardown #1 "I implemented Stripe's ACP over eight weekends"; Show HN; LinkedIn | Published + presented |
| 10 | ElevenLabs voice approval via Concierge (only if 1–9 shipped); teardown #2 "The agent trust layer: market map + what rails can't see" | Voice demo clip + thesis essay |

**Cut-lines if behind schedule (in order):** voice (W10) → walking animations
(house becomes animated rooms + event feed) → virtual-card rail → never the
Guardian, never the console, never W9.
