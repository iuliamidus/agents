# Approvals (W7, session 1)

**Status: built 2026-12-30,** and tried on two real sandbox runs that day: one timed
out (`run_aab7d82f`), one was approved and paid in test mode (`run_f21718e3`). Covers approvals only. The
injected-listing demo and the card rail are separate W7 sessions.

## What you will see

1. The Guardian's lights come on and one turns amber: "It needs a person."
2. The hall phone rings, and keeps ringing. A card asks you: what, which shop, how
   much, **every** reason it needs you, and how long you have.
3. You type your passcode and press **Yes, buy it** or **No**.
4. **Yes:** the Guardian looks the price up again and runs all seven checks again.
   If they pass, the door opens.
   **No, or no answer in 3 minutes:** the door stays shut and nothing is bought.
   **Refresh:** the Guardian looks the price up again, and you are asked again with
   the new price and another 3 minutes. No model is called and no passcode is
   needed, because it buys nothing.

The log view shows the same card. "Past requests" marks the run "Waiting for you".

## What exists already

- **The Guardian, unchanged.** `evaluate` already takes an `approval`. It covers one
  quote, up to a quantity and an amount, once, until it expires. It never overrides
  a failed rule. Tests: `packages/guardian/src/approval.test.ts`.
- **The events, unchanged.** `approval.requested`, `.granted` and `.denied`, plus
  `run.blocked` with `approval_denied` or `approval_timeout`.
- **The house scenes** for all three approval events.

So nothing changes in `packages/guardian` or `packages/schema`.

## How the pause works

**A waiting run is a row in the database, not a process that is waiting.**

```
Treasurer asks to pay
  → Guardian: needs_approval
  → log approval.requested, set the run to `waiting`, stop working

you answer
  → change `waiting` to `running` (only one answer can win)
  → log approval.granted
  → rebuild the run from its events
  → run the Treasurer step again, now with your approval
  → Guardian: fresh price, seven checks → allow → buy
```

Everything needed is in the log: the brief, the quotes, the choice and its reasons,
and the shop check. The normal path and "the server restarted while you were
thinking" are therefore the same code, tested every time.

The cost is one extra Treasurer model call for each approved run.

| If this happens | Then |
|---|---|
| You press Yes twice, or answer in two tabs | The first answer counts. The second is told it's already answered |
| The price drops | It goes ahead at the lower price |
| The price rises, even by a penny | It stops. You said yes to an amount, not to a product |
| The server restarts while waiting | Nothing is lost |
| The server dies just after your yes | The run is closed after 15 minutes. A payment that had started still counts as spent |
| Nobody answers | A check every 5 seconds ends it as `approval_timeout` |
| A rule fails on the second check | Denied. Your yes can't override it |

## Proving it was a person

The rule is that an agent must never be able to give an approval. There are no user
accounts, so:

- **A passcode, typed for every answer.** `APPROVER_PASSCODE` in `.env`, at least 8
  characters. The browser doesn't remember it, so an agent driving your browser
  can't press Yes by itself.
- **No passcode set means no approvals.** The run stops, as it does today.
- **Five wrong tries lock that run,** refreshed or not. It then times out as a no.
- **It is never written down:** not in events, audit records, traces or errors.
- **Our agents have no tool that could reach it.** Their web tools already refuse
  private addresses.
- **Claude Code never holds it either.** Tests use a made-up one. On a real run, you
  press the button.

What it proves is "someone who knows the passcode", so the record says exactly that
and doesn't claim a name.

### The gap we closed first

Both dev servers accepted connections from other devices on your network, and
`POST /runs` didn't check that a request came from our own page. So someone on the
same Wi-Fi, or possibly a web page you have open, could start a paid run. Now they:

- listen on this computer only, unless `OPENHOUSE_HOST` says otherwise
- refuse posts that aren't JSON or that come from another site

The catch: opening the site on a phone takes some settings, listed in `.env.example`.

## Where it is

| File in `apps/server/src` | What it does |
|---|---|
| `access.ts` | who can reach the server |
| `agents/approvals.ts` | writes the question down |
| `agents/answer.ts` | checks an answer, claims the run, ends unanswered ones |
| `agents/rebuild.ts` | works out a run's state from its log |
| `agents/run.ts` | `resumeRun` carries on |

The card is `apps/web/app/runs/[id]/ApprovalCard.tsx`, used by the house and the log.

## What the tests prove

- no passcode, a wrong one, and a sixth try: nothing is bought
- two answers at once: one purchase
- an answer for another run, an old request, or after the deadline: refused
- yes, then the price rises or a rule fails: nothing is bought
- restart while waiting, then yes: bought once
- the passcode appears nowhere in the events, audit records or logs

## Decided

1. **The passcode is typed every time.**
2. **3 minutes, with a refresh.** Ten was too long.
3. **If the price rises after a yes, the run stops.**
4. **Steps still write to shared state.** On 2026-12-29 we said each would return its
   result instead, in this change. Rebuilding from the log didn't need it.
