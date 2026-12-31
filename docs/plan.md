# Open House — Weekend Plan

Transcribed from `docs/brief.md` §8. Each weekend is 10+ hrs. **Objective** =
what gets built; **Definition of done** = the "ship line" that closes the
weekend. All work is on `main`; tag each weekend `w1`…`w10` when it is done.

**Where we are:** W1–W3b are built. **W4, the Guardian, is built and connected,** and has
stopped a live run. Still to do before tagging it: the owner's line-by-line review.
The W5 design pass is done, and it brought the W6 dollhouse forward: every run now plays out in
the house, with the plain log one click away. The console is still to build.
W7's approvals and its injection demo, the trick shop, are built too; the demo has not been run with real agents yet.
W3b was inserted on 2026-12-28 when the project moved from a stored catalogue to live search. Later weekends
keep their numbers, because the decision log, tags and code refer to them; they
just start one weekend later.

| Wknd | Objective (build) | Definition of done (ship line) |
|---|---|---|
| 1 ✅ | Read ACP spec + Stripe agentic docs; **design the event schema first**; scaffold public repo; architecture doc | Repo public, schema committed |
| 2 ✅ | ACP merchant: checkout endpoints (test mode); catalog ingestion v1 (ingestion superseded by W3b) | curl-able checkout; Scout shops a multi-merchant catalog |
| 3 ✅ | Agent pipeline v1 (Scout/Analyst/Treasurer); thin end-to-end slice with plain event log | Agent completes a purchase, events streaming |
| **3b** ✅ | **Live discovery:** Scout searches live sources; `Quote` passed by id; `human` and `sandbox` endings; stored catalogue deleted; audit-trail defects fixed | One brief ends in a real store's checkout link, another in a sandbox order, with no `products` table |
| 4 | **Guardian**: live re-quote, seven controls, full audit record; package as standalone OSS module | Gateway blocks/allows/logs correctly, including a moved price |
| 5 | **UI design pass first**, then Console mode: timeline, verdicts, audit export | Credible enterprise view, demoable; an agent can read the same run as JSON |
| 6 | House mode v1: rooms, sprites, event-driven scene beats | Characters act out a real run |
| 7 | Adversarial weekend + approval queue + virtual-card rail | The injection-blocked clip recorded |
| 8 | Ship: hosted demo (rate-limited), README, docs, licence; documented agent API | Anyone can try it |
| 9 | **Distribution (non-negotiable):** AI Tinkerers London demo; teardown #1 "I implemented Stripe's ACP over eight weekends"; Show HN; LinkedIn | Published + presented |
| 10 | ElevenLabs voice approval via Concierge (only if 1–9 shipped); teardown #2 "The agent trust layer: market map + what rails can't see" | Voice demo clip + thesis essay |

**Cut-lines if behind schedule (in order):** voice (W10) → walking animations
(house becomes animated rooms + event feed) → virtual-card rail → never the
Guardian, never the console, never W9.

## W3b in order

1. ✅ **Prove the source** (2026-12-28). Shopify's Global Catalog works live for a
   UK buyer with no token. Results in `decisions.md`.
2. **Settle the terms** on keeping quoted prices in the audit log. Shopify's API
   terms don't address it (`design.md` §11), so ask them or log less.
3. ✅ **Schema:** `Quote`, run `mode`, the new and changed events; quotes passed
   by id; defects 1–3 fixed (2026-12-28).
4. ✅ **Live Scout**, with limits on searches, pages and time (2026-12-28).
5. ✅ **Checkout from quotes, two endings,** and a check of the quote against the
   shop's own page (2026-12-28).
6. ✅ **Fix the defects** listed in `design.md` §12 (2026-12-28).
7. ✅ **Delete** the `products` table, seed, `sources.yaml`, ingest CLI, Shopify
   feed adapter and page cache. Last, so there is always a working pipeline.

## Later: a standout UI for humans and agents

Not needed yet. It starts with the design pass at W5, once the Guardian gives
the interface something worth showing.

- **Humans** watch the search happen live, compare quotes side by side, see why
  one won, and approve or open checkout in one clear step.
- **Agents** get the same runs, quotes, verdicts and approval status through a
  documented JSON API. An MCP server is an option once the API settles.
- Pages use semantic HTML, clear labels and full keyboard support, which serves
  assistive technology and browsing agents alike.
- **An agent must never be able to grant an approval meant for a human.**
- House and Console stay as the two views of one stream. The API is that same
  stream without pixels, not a third source of truth.
