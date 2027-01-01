// Turns a run's events into scenes. One entry per event type, so a new type in
// the schema is a type error here until someone decides what the house does.
//
// Everything on stage comes from the events. If a scene needs a fact that isn't
// in one, the schema is what has to change: the plain log must be able to show it.

import type { Event, EventTypeName, Quote } from "@openhouse/schema";
import { money } from "../lib/events";
import { DOLLS, type DollName, type Move, type Stage } from "./stage";

type Beats = {
  [K in EventTypeName]: (stage: Stage, event: Extract<Event, { type: K }>, run: RunSoFar) => Move;
};

interface RunSoFar {
  quotes: Quote[];
  searches: number;
}

function short(text: string, max = 52): string {
  const clean = text.trim().replace(/\s+/g, " ");
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).replace(/[\s,.;:–-]+\S*$/, "")}…`;
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

function* atTheDoor(stage: Stage): Move {
  yield* stage.together(stage.goTo("treasurer", 2, 978), stage.goTo("guardian", 2, 1050));
  stage.dolls.treasurer.look = 1;
  stage.dolls.guardian.look = -1;
}

const beats: Beats = {
  *"run.created"(stage, { payload }) {
    Object.assign(stage.props.letter, { on: true, by: null, x: 1190, y: 571 });
    yield* stage.tween(350, (p) => {
      stage.door = p;
    });
    yield* stage.toss("letter", 1050, 571, 14);
    stage.take("guardian", "letter");
    yield* stage.tween(350, (p) => {
      stage.door = 1 - p;
    });
    yield* stage.speak("guardian", `A request: “${short(payload.brief_text, 80)}”`);
    // Said to us. Real agents only ever get the request.
    if (payload.exercise) {
      yield* stage.speak("guardian", "Between us: one of today’s shops is a trick.");
    }
  },

  *"brief.parsed"(stage, { payload: { intent } }) {
    yield* stage.handOver("letter", "guardian", "scout", 0, 540, 1);
    stage.sendHome("guardian");
    const limit = intent.budget ? `, up to ${money(intent.budget)}` : "";
    yield* stage.speak("scout", `${short(intent.item)}${limit}. I’ll look.`);
    stage.putAway("letter");
  },

  *"scout.source_queried"(stage, { payload }, run) {
    // A long search shouldn't mean a long walk: step to and fro at the telescope.
    yield* stage.goTo("scout", 0, run.searches++ % 2 === 0 ? 384 : 440);
    stage.dolls.scout.look = -1;
    if (run.searches === 1) yield* stage.speak("scout", "Searching live shops.");
    else yield* stage.wait(payload.error ? 250 : 450);
  },

  *"scout.candidate_added"(stage, { payload }, run) {
    run.quotes.push(payload.quote);
    yield* stage.goTo("scout", 0, 880);
    stage.dolls.scout.look = 1;
    stage.take("scout", "crate");
    stage.planeIn(() => stage.show({ crate: stage.view.crate + 1 }));
    yield* stage.wait(300);
  },

  *"analyst.shortlisted"(stage, { payload }, run) {
    yield* stage.planesLanded();
    yield* stage.speak("scout", `${plural(run.quotes.length, "find")}, priced by the shops.`);
    yield* stage.handOver("crate", "scout", "analyst", 1, 540, 1);
    stage.sendHome("scout");
    yield* stage.goTo("analyst", 1, 500);
    stage.dolls.analyst.look = -1;
    stage.putAway("crate");
    for (const q of run.quotes) {
      const pin = { id: q.quote_id, price: money(q.price), state: "open" as const };
      stage.show({ pins: [...stage.view.pins, pin], room: "study" });
      yield* stage.wait(140);
    }
    yield* stage.speak(
      "analyst",
      `I’ll score them on ${plural(payload.criteria.length, "point")}.`,
    );
  },

  *"analyst.decided"(stage, { payload: { chosen } }) {
    const price = money(chosen.price);
    const ids = stage.view.pins.map((p) => p.id).filter((id) => id !== chosen.quote_id);
    for (const id of ids.reverse()) {
      stage.show({
        pins: stage.view.pins.map((p) => (p.id === id ? { ...p, state: "passed" } : p)),
      });
      yield* stage.wait(140);
    }
    stage.show({
      tag: price,
      pins: stage.view.pins.map((p) => (p.id === chosen.quote_id ? { ...p, state: "chosen" } : p)),
    });
    stage.take("analyst", "tag");
    yield* stage.speak("analyst", `This one: ${short(chosen.title)}, ${price}.`);
    yield* stage.handOver("tag", "analyst", "treasurer", 2, 500, 1);
    stage.sendHome("analyst");
  },

  *"analyst.declined"(stage) {
    stage.show({ pins: stage.view.pins.map((p) => ({ ...p, state: "passed" })) });
    yield* stage.speak("analyst", "None of these is right. I won’t pick one.");
  },

  *"treasurer.store_checked"(stage, { payload }) {
    yield* stage.goTo("treasurer", 2, 500);
    stage.dolls.treasurer.look = -1;
    stage.show({
      shopPrice: payload.store_price ? money(payload.store_price) : "?",
      room: "counting",
    });
    const line = {
      match: "The shop itself agrees.",
      price_differs: "The shop itself has another price.",
      currency_differs: "The shop charges in another currency.",
      unknown: "The shop couldn’t confirm that price.",
    }[payload.result];
    yield* stage.speak("treasurer", line);
  },

  *"guardian.requoted"(stage, { payload: { original, fresh } }) {
    yield* atTheDoor(stage);
    const line =
      fresh.status === "unavailable"
        ? "I couldn’t confirm that price."
        : fresh.price.currency === original.price.currency &&
            fresh.price.amount_minor === original.price.amount_minor
          ? `I looked it up again. Still ${money(fresh.price)}.`
          : `I looked it up again. Now it’s ${money(fresh.price)}.`;
    if (fresh.status === "fetched") stage.show({ tag: money(fresh.price) });
    yield* stage.speak("guardian", line);
  },

  *"guardian.evaluated"(stage, { payload: { action, rules, verdict, approval_id } }) {
    yield* atTheDoor(stage);
    if (action.quantity > 1) {
      yield* stage.speak(
        "treasurer",
        `${action.quantity} of these, please. That’s ${money(action.amount)}.`,
      );
    }
    stage.show({ room: "porch" });
    for (const [i, rule] of rules.entries()) {
      stage.show({ lights: stage.view.lights.map((v, j) => (i === j ? rule.verdict : v)) });
      yield* stage.wait(300);
    }
    const warnings = rules.filter((r) => r.verdict === "warn").length;
    const line = {
      allow: approval_id
        ? "It passes, and a person said yes."
        : warnings
          ? `You may pass, with ${plural(warnings, "caution")}.`
          : "You may pass.",
      deny: "No. That breaks a rule.",
      needs_approval: "I can’t decide this one. It needs a person.",
    }[verdict];
    yield* stage.speak("guardian", line);
  },

  *"guardian.refused"(stage, { payload }) {
    yield* atTheDoor(stage);
    if (payload.requested_quantity > 1) {
      yield* stage.speak("treasurer", `${payload.requested_quantity} of these, please.`);
    }
    stage.dolls.guardian.arms = "up";
    yield* stage.speak("guardian", "That isn’t what was agreed. No.");
    stage.dolls.guardian.arms = "idle";
  },

  *"approval.requested"(stage, { payload }) {
    stage.ringing = true; // until the next scene, however long the answer takes
    yield* stage.goTo("concierge", 1, 905);
    yield* stage.wait(600);
    stage.dolls.concierge.arms = "wave";
    yield* stage.speak("concierge", `We need your answer. ${short(payload.reason, 80)}`);
    stage.dolls.concierge.arms = "idle";
  },

  *"approval.granted"(stage) {
    stage.show({ lights: stage.view.lights.map((v) => (v === "needs_approval" ? "pass" : v)) });
    yield* stage.speak("concierge", "That’s a yes.");
    stage.sendHome("concierge");
  },

  *"approval.denied"(stage) {
    stage.show({ lights: stage.view.lights.map((v) => (v === "needs_approval" ? "fail" : v)) });
    yield* stage.speak("concierge", "That’s a no.");
    stage.sendHome("concierge");
  },

  *"treasurer.checkout_created"(stage) {
    stage.putAway("tag");
    stage.take("treasurer", "coin");
    yield* stage.together(
      stage.goTo("guardian", 2, 1000),
      stage.goTo("treasurer", 2, 930),
      stage.tween(600, (p) => {
        stage.door = p;
      }),
    );
    yield* stage.goTo("treasurer", 2, 1236);
  },

  *"treasurer.payment_authorized"(stage, { payload }) {
    yield* stage.goTo("treasurer", 2, 1236);
    yield* stage.toss("coin", 1300, 548, 24);
    stage.putAway("coin");
    Object.assign(stage.props.parcel, { on: true, by: null, x: 1300, y: 536 });
    yield* stage.wait(300);
    yield* stage.toss("parcel", 1240, 571, 26);
    stage.take("treasurer", "parcel");
    yield* stage.speak(
      "treasurer",
      `${money(payload.amount)} paid in the test shop. No real money.`,
    );
    yield* stage.goTo("treasurer", 2, 900);
    yield* stage.tween(500, (p) => {
      stage.door = 1 - p;
    });
  },

  *"treasurer.checkout_handed_off"(stage, { payload }) {
    stage.putAway("tag");
    stage.take("treasurer", "link");
    yield* stage.handOver("link", "treasurer", "concierge", 1, 940, -1);
    stage.sendHome("treasurer");
    stage.dolls.concierge.arms = "wave";
    yield* stage.speak(
      "concierge",
      `Here’s your link to ${short(payload.merchant, 36)}. You decide, and you pay.`,
    );
    stage.dolls.concierge.arms = "idle";
  },

  // Paperwork. It goes in the archive, and nobody acts it out.
  *"model.called"() {},

  *"run.completed"(stage) {
    stage.sendHome("guardian", "treasurer");
    yield* stage.hop(...DOLLS);
  },

  *"run.blocked"(stage, { payload }, run) {
    yield* stage.planesLanded();
    const searching = run.quotes.length === 0;
    const [who, line]: [DollName, string] =
      payload.blocked_by === "no_suitable_candidate"
        ? [searching ? "scout" : "analyst", "Nothing suitable, so nothing bought."]
        : payload.blocked_by === "error"
          ? ["guardian", "Something went wrong, so we stopped."]
          : payload.blocked_by === "store_price_mismatch"
            ? ["treasurer", "The prices don’t agree, so we stopped."]
            : payload.blocked_by === "approval_timeout"
              ? ["concierge", "Nobody answered, so nothing was bought."]
              : ["guardian", "The door stays shut. Nothing was bought."];
    if (who === "guardian") stage.dolls.guardian.arms = "up";
    yield* stage.speak(who, line);
    stage.dolls.guardian.arms = "idle";
    stage.putAway("tag", "crate", "letter", "coin");
    stage.sendHome(...DOLLS);
  },
};

const FILED_BY: Record<Event["actor"], DollName> = {
  system: "guardian",
  human: "concierge",
  scout: "scout",
  analyst: "analyst",
  treasurer: "treasurer",
  guardian: "guardian",
  concierge: "concierge",
};

/** Any faster and the speech bubbles can't be read. */
const MOST_HURRIED = 2.4;
const FRAME = 0.05;
const TOO_LONG = 20_000; // frames; a scene that never ends must not hang the page

export class Director {
  /** Events so far. A live run adds to it while earlier scenes are playing. */
  script: readonly Event[] = [];
  /** How many scenes have finished. */
  played = 0;
  /** The scene on stage now, or null between scenes. */
  private scene: Move | null = null;
  private run: RunSoFar = { quotes: [], searches: 0 };

  constructor(private readonly stage: Stage) {}

  get done(): boolean {
    const last = this.script[this.played - 1];
    return last?.type === "run.completed" || last?.type === "run.blocked";
  }

  /**
   * How fast to play to keep up with a live run: 1 when level with it, faster the
   * more scenes are waiting. At a fixed pace the house ended 35 seconds late.
   */
  get pace(): number {
    const waiting = this.script.length - this.filed;
    return Math.min(MOST_HURRIED, 1 + Math.max(0, waiting - 1) * 0.6);
  }

  /** How many cards are in the archive: every event whose scene has begun. */
  get filed(): number {
    return this.played + (this.scene ? 1 : 0);
  }

  tick(dt: number) {
    this.stage.tick(dt);
    if (!this.scene) {
      const event = this.script[this.played];
      if (!event) return;
      this.stage.ringing = false;
      this.stage.file(FILED_BY[event.actor]);
      // `type` picks the entry, so the pair always matches; TypeScript can't see that.
      const beat = beats[event.type] as (s: Stage, e: Event, r: RunSoFar) => Move;
      this.scene = beat(this.stage, event, this.run);
      this.stage.show({});
    }
    if (this.scene.next().done) {
      this.scene = null;
      this.played++;
      this.stage.show({});
    }
  }

  /** Play the next scene to its end without drawing it. */
  private skipOne() {
    const target = this.played + 1;
    for (let i = 0; i < TOO_LONG && this.played < target && this.script[this.played]; i++) {
      this.tick(FRAME);
    }
  }

  /** One scene as a still picture. Its line stays in `lastLine`, for the caption. */
  cut() {
    this.quietly(() => {
      this.stage.lastLine = null;
      this.skipOne();
      this.settle();
    });
  }

  /** Go to the point where `count` scenes have finished, from the beginning. */
  seek(count: number) {
    this.quietly(() => {
      this.stage.reset();
      this.scene = null;
      this.played = 0;
      this.run = { quotes: [], searches: 0 };
      while (this.played < Math.min(count, this.script.length)) {
        const before = this.played;
        this.stage.lastLine = null;
        this.skipOne();
        if (this.played === before) break;
      }
      this.settle();
    });
  }

  /** Let walks home finish, so a jump doesn't land on dolls in mid-stride. */
  private settle() {
    for (let i = 0; i < 300; i++) this.stage.tick(FRAME);
  }

  private quietly(work: () => void) {
    this.stage.fast = true;
    work();
    this.stage.fast = false;
    this.stage.announce();
  }
}
