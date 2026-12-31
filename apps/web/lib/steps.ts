import type { Event, EventTypeName } from "@openhouse/schema";
import { money } from "./events";

// A run in six steps, each with its result in a few words. Worked out from the
// events alone, so the house and the log say the same thing about the same run.

export const STEPS = ["request", "search", "choice", "price", "guardian", "ending"] as const;
export type StepId = (typeof STEPS)[number];

export const STEP_NAMES: Record<StepId, { title: string; does: string }> = {
  request: {
    title: "Request",
    does: "Your words, and what they were understood to mean.",
  },
  search: {
    title: "Search",
    does: "Scout looks in live shops. Our code reads each price from the shop, never the agent.",
  },
  choice: {
    title: "Choice",
    does: "The Analyst compares every find, and has to give a reason for each one it turns down.",
  },
  price: {
    title: "Shop’s price",
    does: "The Treasurer compares the price we were given with the shop’s own page.",
  },
  guardian: {
    title: "Guardian",
    does: "The last check before money can move. It doesn’t trust the agents, and asks you when it isn’t sure.",
  },
  ending: { title: "Ending", does: "What happened in the end." },
};

// A new event type is a type error here until someone decides which step it belongs to.
const STEP_OF: Record<EventTypeName, StepId> = {
  "run.created": "request",
  "brief.parsed": "request",
  "scout.source_queried": "search",
  "scout.candidate_added": "search",
  "analyst.shortlisted": "choice",
  "analyst.decided": "choice",
  "analyst.declined": "choice",
  "treasurer.store_checked": "price",
  "guardian.requoted": "guardian",
  "guardian.evaluated": "guardian",
  "guardian.refused": "guardian",
  "approval.requested": "guardian",
  "approval.granted": "guardian",
  "approval.denied": "guardian",
  "treasurer.checkout_created": "ending",
  "treasurer.payment_authorized": "ending",
  "treasurer.checkout_handed_off": "ending",
  "run.completed": "ending",
  "run.blocked": "ending",
};

export interface Step {
  id: StepId;
  /** `skipped`: the run ended without needing it. */
  state: "waiting" | "now" | "done" | "stopped" | "skipped";
  /** The result in a few words. */
  result: string;
  events: Event[];
  /** From the end of the step before to the end of this one. Null until it is over. */
  ms: number | null;
}

export function runSteps(events: readonly Event[]): Step[] {
  const last = events.at(-1);
  const over = last?.type === "run.completed" || last?.type === "run.blocked";
  const reached = last ? STEPS.indexOf(STEP_OF[last.type]) : -1;
  let clock = events[0] ? Date.parse(events[0].ts) : 0;

  return STEPS.map((id, i) => {
    const mine = events.filter((e) => STEP_OF[e.type] === id);
    const end = mine.at(-1);
    let state: Step["state"];
    if (!end) state = over || i < reached ? "skipped" : "waiting";
    else if (i === reached && !over) state = "now";
    else state = refused(mine) ? "stopped" : "done";
    let ms: number | null = null;
    if (end && state !== "now") {
      ms = Math.max(0, Date.parse(end.ts) - clock);
      clock = Date.parse(end.ts);
    }
    const result = end ? resultOf(id, mine) : state === "skipped" ? "Not needed" : "Not yet";
    return { id, state, result, events: mine, ms };
  });
}

/** Whether this step is where the answer was no. */
function refused(mine: readonly Event[]): boolean {
  const end = mine.at(-1);
  switch (end?.type) {
    case "analyst.declined":
    case "guardian.refused":
    case "approval.requested": // and nobody answered
    case "approval.denied":
    case "run.blocked":
      return true;
    case "guardian.evaluated":
      return end.payload.verdict === "deny";
    default:
      return false;
  }
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function resultOf(id: StepId, mine: readonly Event[]): string {
  const find = <T extends EventTypeName>(type: T) =>
    mine.findLast((e): e is Extract<Event, { type: T }> => e.type === type)?.payload as
      | Extract<Event, { type: T }>["payload"]
      | undefined;
  const many = (type: EventTypeName) => mine.filter((e) => e.type === type).length;

  switch (id) {
    case "request": {
      const intent = find("brief.parsed")?.intent;
      if (!intent) return "Reading it";
      return intent.budget ? `Up to ${money(intent.budget)}` : "No budget given";
    }
    case "search":
      return `${count(many("scout.candidate_added"), "find")}, ${count(many("scout.source_queried"), "look-up")}`;
    case "choice": {
      const decided = find("analyst.decided");
      if (decided) return `Picked 1, passed on ${decided.alternatives_rejected.length}`;
      if (find("analyst.declined")) return "None were right";
      return "Comparing";
    }
    case "price": {
      const check = find("treasurer.store_checked");
      if (check?.result === "match") return "Matches";
      return check?.store_price ? `Shop says ${money(check.store_price)}` : "Couldn’t confirm";
    }
    case "guardian":
      return guardianSaid(mine);
    case "ending": {
      if (find("run.blocked")) return "Nothing bought";
      const done = find("run.completed");
      if (!done) return "Finishing";
      return done.outcome === "purchased" ? "Practice purchase" : "Yours to pay";
    }
  }
}

function guardianSaid(mine: readonly Event[]): string {
  const asked = mine.some((e) => e.type === "approval.granted");
  const end = mine.at(-1);
  switch (end?.type) {
    case "guardian.refused":
      return "Said no";
    case "guardian.evaluated": {
      const { verdict, rules } = end.payload;
      if (verdict === "deny") return "Said no";
      if (verdict === "needs_approval") return "Needs a person";
      if (asked) return "You said yes";
      const warnings = rules.filter((r) => r.verdict === "warn").length;
      return warnings ? `Yes, with ${count(warnings, "warning")}` : "Yes, no concerns";
    }
    case "approval.requested":
      return "Asked you";
    case "approval.granted":
      return "You said yes";
    case "approval.denied":
      return "Not approved";
    default:
      return "Checking";
  }
}

/** "0.4 s", "12 s", "2 min 5 s". */
export function duration(ms: number): string {
  const s = ms / 1000;
  if (s < 10) return `${s.toFixed(1)} s`;
  const whole = Math.round(s);
  if (whole < 60) return `${whole} s`;
  return `${Math.floor(whole / 60)} min ${whole % 60} s`;
}
