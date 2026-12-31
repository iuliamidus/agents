import { type Event, eventSchemas } from "@openhouse/schema";
import { describe, expect, it } from "vitest";
import { STEPS, duration, runSteps } from "./steps";

let second = 0;
const ev = (type: string, payload: object = {}) =>
  ({ type, payload, ts: new Date(second++ * 1000).toISOString() }) as unknown as Event;
const gbp = (amount_minor: number) => ({ amount_minor, currency: "GBP" });
const start = () => {
  second = 0;
  return [
    ev("run.created"),
    ev("brief.parsed", { intent: { budget: gbp(4000) } }),
    ev("scout.source_queried"),
    ev("scout.candidate_added"),
    ev("scout.candidate_added"),
  ];
};
const decided = () => ev("analyst.decided", { alternatives_rejected: [{}] });
const judged = (verdict: string) => ev("guardian.evaluated", { verdict, rules: Array(7).fill({}) });
const brief = (events: Event[]) => runSteps(events).map((s) => `${s.state}: ${s.result}`);

describe("runSteps", () => {
  it("shows where a live run has got to", () => {
    expect(brief(start())).toEqual([
      "done: Up to £40.00",
      "now: 2 finds, 1 look-up",
      "waiting: Not yet",
      "waiting: Not yet",
      "waiting: Not yet",
      "waiting: Not yet",
    ]);
  });

  it("reads a whole run, including the person's answer", () => {
    const events = [
      ...start(),
      decided(),
      ev("treasurer.store_checked", { result: "match" }),
      judged("needs_approval"),
      ev("approval.requested"),
      ev("approval.granted"),
      judged("allow"),
      ev("run.completed", { outcome: "purchased" }),
    ];
    expect(brief(events).slice(2)).toEqual([
      "done: Picked 1, passed on 1",
      "done: Matches",
      "done: You said yes",
      "done: Practice purchase",
    ]);
  });

  it("says which step the no came from", () => {
    const events = [...start(), decided(), ev("guardian.refused"), ev("run.blocked")];
    expect(brief(events).slice(3)).toEqual([
      "skipped: Not needed",
      "stopped: Said no",
      "stopped: Nothing bought",
    ]);
  });

  it("doesn't leave out a warning just because the answer was yes", () => {
    const said = (rules: object[]) =>
      runSteps([...start(), ev("guardian.evaluated", { verdict: "allow", rules })])[4]?.result;
    expect(said([{ verdict: "pass" }, { verdict: "warn" }])).toBe("Yes, with 1 warning");
    expect(said([{ verdict: "pass" }])).toBe("Yes, no concerns");
  });

  it("never calls an unanswered question a yes", () => {
    const events = [
      ...start(),
      decided(),
      judged("needs_approval"),
      ev("approval.requested"),
      ev("run.blocked"),
    ];
    expect(runSteps(events)[4]).toMatchObject({ state: "stopped", result: "Asked you" });
  });

  it("puts every kind of event in a step, so nothing on the record goes unseen", () => {
    second = 0;
    const events = Object.keys(eventSchemas).map((type) => ({ ...ev(type), type }) as Event);
    // Only the grouping is under test here, so give results something to read.
    for (const e of events) {
      Object.assign(e.payload, {
        intent: {},
        alternatives_rejected: [],
        rules: [],
      });
    }
    const placed = runSteps(events).flatMap((s) => s.events);
    expect(placed).toHaveLength(events.length);
  });

  it("times the steps so that they add up to the run", () => {
    const events = [...start(), decided(), ev("run.blocked")];
    const total = runSteps(events).reduce((sum, s) => sum + (s.ms ?? 0), 0);
    expect(total).toBe(6000);
    expect(runSteps([])).toHaveLength(STEPS.length);
  });
});

it("writes a duration the way a person would", () => {
  expect([400, 12_300, 125_000].map(duration)).toEqual(["0.4 s", "12 s", "2 min 5 s"]);
});
