import { type Event, eventSchemas } from "@openhouse/schema";
import { describe, expect, it } from "vitest";
import { cents } from "./cost";
import { STEPS, duration, runCost, runSteps } from "./steps";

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

describe("what a run cost", () => {
  const call = (actor: string, cost_micro_usd: number | null) =>
    ({ ...ev("model.called", { cost_micro_usd }), actor }) as Event;
  const costs = (events: Event[]) => runSteps(events).map((s) => s.cost);
  const nothing = { calls: 0, micros: 0, unknown: 0 };
  const run = () => {
    const [created, parsed, ...found] = start() as [Event, Event, ...Event[]];
    return [
      created,
      call("system", 1000),
      parsed,
      call("scout", 2000),
      ...found,
      call("scout", 3000),
      call("analyst", 20_000),
      decided(),
      ev("treasurer.store_checked", { result: "match" }),
      call("treasurer", 400),
      judged("allow"),
      ev("treasurer.checkout_created"),
      call("treasurer", 500),
      ev("run.completed", { outcome: "purchased" }),
    ];
  };

  it("goes with the step it paid for, and the Guardian's is nothing", () => {
    expect(costs(run())).toEqual([
      { calls: 1, micros: 1000, unknown: 0 },
      { calls: 2, micros: 5000, unknown: 0 },
      { calls: 1, micros: 20_000, unknown: 0 },
      { calls: 1, micros: 400, unknown: 0 },
      nothing,
      { calls: 1, micros: 500, unknown: 0 },
    ]);
    expect(runCost(run())).toEqual({ calls: 6, micros: 26_900, unknown: 0 });
  });

  it("changes nothing else about the steps", () => {
    const without = run().filter((e) => e.type !== "model.called");
    expect(brief(run())).toEqual(brief(without));
  });

  it("counts a call whose cost isn't known, rather than calling it free", () => {
    expect(costs([...start(), call("analyst", null)])[2]).toEqual({
      calls: 1,
      micros: 0,
      unknown: 1,
    });
  });

  it("says nothing about runs from before costs were kept", () => {
    expect(costs(start())).toEqual(STEPS.map(() => null));
    expect(runCost(start())).toBeNull();
  });

  it("doesn't show a step as finished when only its model call is there", () => {
    const events = [...start(), call("analyst", null), ev("run.blocked")];
    expect(brief(events)[2]).toBe("stopped: Didn’t finish");
  });

  // The Treasurer is asked again after a person says yes. Filed under an earlier step,
  // that call would add the whole wait to it.
  it("keeps the wait for a person in the Guardian's step", () => {
    const events = [
      ...start(),
      decided(),
      ev("treasurer.store_checked", { result: "match" }),
      ev("approval.granted"),
      call("treasurer", 400),
      judged("allow"),
    ];
    const steps = runSteps(events);
    expect(steps[3]?.ms).toBe(1000);
    expect(steps[4]?.cost?.calls).toBe(1);
  });
});

it("writes a cost in cents, and never rounds a real one to nothing", () => {
  expect([0, 300, 2400, 23_600, 1_204_000].map(cents)).toEqual([
    "0¢",
    "under 0.1¢",
    "0.2¢",
    "2.4¢",
    "$1.20",
  ]);
});

it("writes a duration the way a person would", () => {
  expect([400, 12_300, 125_000].map(duration)).toEqual(["0.4 s", "12 s", "2 min 5 s"]);
});
