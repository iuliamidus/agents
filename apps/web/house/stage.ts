// The dollhouse as a small world: where every doll, prop and lift is, and how
// they move. It knows nothing about React, SVG or events. The director tells it
// what happens; `House.tsx` draws whatever is here.
//
// Moves are generators. Each `yield` ends one frame, so a whole scene can be
// paused, sped up, or run to its end in a loop when someone scrubs the timeline.

import type { RuleVerdict } from "@openhouse/schema";

export const DOLLS = ["scout", "analyst", "treasurer", "guardian", "concierge"] as const;
export type DollName = (typeof DOLLS)[number];
export const PROPS = ["letter", "crate", "tag", "coin", "parcel", "link"] as const;
export type PropName = (typeof PROPS)[number];
export const ROOMS = ["attic", "study", "hall", "counting", "porch"] as const;
export type Room = (typeof ROOMS)[number];

export const WORLD = { width: 1440, height: 850 };
export const FLOORS = [285, 465, 645, 815] as const; // attic, first, ground, basement
export const LIFT_X = 690;
const HOME: Record<DollName, [floor: number, x: number]> = {
  scout: [0, 540],
  analyst: [1, 540],
  treasurer: [2, 500],
  guardian: [2, 1050],
  concierge: [1, 940],
};
export const PLANES = 8;
export const CARDS = 4;

export type Move = Generator<void, void, void>;
type Arms = "idle" | "carry" | "reachR" | "reachL" | "up" | "wave";
type Pose = [left: number, right: number, leftElbow: number, rightElbow: number];
const ARM_ANGLES: Record<Arms, Pose> = {
  idle: [9, -9, -14, 14],
  carry: [16, -16, -66, 66],
  reachR: [-30, -72, -34, -14],
  reachL: [72, 30, 14, 34],
  up: [150, -150, 12, -12],
  wave: [9, -142, -14, -22],
};
/** How high above the floor a doll's hands hold something. */
const HANDS = 74;

export interface Doll {
  x: number;
  y: number;
  floor: number;
  look: number;
  hop: number;
  jump: number;
  tilt: number;
  /** Swing of the legs, in degrees: one goes this way and the other goes back. */
  stride: number;
  arms: Arms;
  left: number;
  right: number;
  leftElbow: number;
  rightElbow: number;
  held: boolean;
  falling: boolean;
  riding: boolean;
  /** Goes up with every new errand, so an older one can see it was replaced. */
  errand: number;
}
interface Prop {
  on: boolean;
  by: DollName | null;
  x: number;
  y: number;
}
interface Flying {
  x: number;
  y: number;
  turn: number;
}

export type PinState = "open" | "passed" | "chosen";
export interface Pin {
  id: string;
  price: string;
  state: PinState;
}

/** The part of the world that React draws, as opposed to what moves each frame. */
export interface View {
  who: DollName | null;
  say: string | null;
  room: Room | null;
  pins: Pin[];
  lights: (RuleVerdict | null)[];
  shopPrice: string | null;
  crate: number;
  tag: string | null;
}
const EMPTY: View = {
  who: null,
  say: null,
  room: null,
  pins: [],
  lights: Array(7).fill(null),
  shopPrice: null,
  crate: 0,
  tag: null,
};

const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n));
const smooth = (p: number) => p * p * (3 - 2 * p);

export function roomOf(d: Pick<Doll, "floor" | "x">): Room | null {
  if (d.floor === 0) return "attic";
  if (d.floor === 1) return d.x < LIFT_X ? "study" : "hall";
  if (d.floor === 2) return d.x < LIFT_X ? "counting" : "porch";
  return null;
}

export class Stage {
  dolls!: Record<DollName, Doll>;
  props!: Record<PropName, Prop>;
  lift!: { y: number; busy: boolean };
  door = 0;
  ringing = false;
  planes: (Flying | null)[] = [];
  cards: (Flying | null)[] = [];
  view: View = EMPTY;
  /** The last thing anyone said, for readers who don't watch the animation. */
  lastLine: string | null = null;
  /** True while frames are being skipped: no one is watching, so nothing is announced. */
  fast = false;
  private dt = 0;
  private background: Move[] = [];

  constructor(private readonly onView: () => void = () => {}) {
    this.reset();
  }

  reset() {
    this.dolls = Object.fromEntries(
      DOLLS.map((name) => {
        const [floor, x] = HOME[name];
        const doll: Doll = {
          x,
          y: FLOORS[floor]!,
          floor,
          look: 0,
          hop: 0,
          jump: 0,
          tilt: 0,
          stride: 0,
          arms: "idle",
          left: 9,
          right: -9,
          leftElbow: -14,
          rightElbow: 14,
          held: false,
          falling: false,
          riding: false,
          errand: 0,
        };
        return [name, doll];
      }),
    ) as Record<DollName, Doll>;
    this.props = Object.fromEntries(
      PROPS.map((name) => [name, { on: false, by: null, x: 0, y: 0 }]),
    ) as unknown as Record<PropName, Prop>;
    this.lift = { y: FLOORS[2], busy: false };
    this.door = 0;
    this.ringing = false;
    this.planes = Array(PLANES).fill(null);
    this.cards = Array(CARDS).fill(null);
    this.background = [];
    this.lastLine = null;
    this.view = EMPTY;
  }

  show(patch: Partial<View>) {
    this.view = { ...this.view, ...patch };
    if (!this.fast) this.onView();
  }

  announce() {
    this.onView();
  }

  /** Move everything that isn't part of the current scene on by one frame. */
  tick(dt: number) {
    this.dt = dt;
    this.background = this.background.filter((move) => !move.next().done);
    for (const prop of Object.values(this.props)) {
      if (!prop.by) continue;
      const d = this.dolls[prop.by];
      prop.x = d.x + d.look * 5;
      prop.y = d.y - HANDS - d.hop - d.jump;
    }
  }

  /** Arms and tilt ease towards the pose. Only looks, so it runs even when paused. */
  pose(dt: number, now: number, still: boolean) {
    for (const name of DOLLS) {
      const d = this.dolls[name];
      const carrying = Object.values(this.props).some((p) => p.on && p.by === name);
      const arms = d.arms !== "idle" ? d.arms : d.held ? "up" : carrying ? "carry" : "idle";
      const [left, right, leftElbow, rightElbow] = ARM_ANGLES[arms];
      const k = still ? 1 : Math.min(1, dt * 12);
      // Free arms swing against the legs.
      const swing = arms === "idle" ? d.stride * 0.6 : 0;
      d.leftElbow += (leftElbow - d.leftElbow) * k;
      d.rightElbow += (rightElbow - d.rightElbow) * k;
      d.left += (left - swing - d.left) * k;
      const wave = arms === "wave" && !still ? Math.sin(now * 9) * 10 : 0;
      d.right += (right + swing + wave - d.right) * k;
      if (d.held) d.tilt = still ? 0 : Math.sin(now * 8) * 6;
    }
  }

  // ── Small moves ───────────────────────────────────────────────────────────

  *wait(ms: number): Move {
    for (let t = 0; t < ms; ) {
      t += this.dt * 1000;
      yield;
    }
  }

  *tween(ms: number, draw: (p: number) => void): Move {
    for (let t = 0; t < ms; ) {
      t += this.dt * 1000;
      draw(Math.min(1, t / ms));
      yield;
    }
  }

  *together(...moves: Move[]): Move {
    let live = moves;
    while (true) {
      live = live.filter((m) => !m.next().done);
      if (live.length === 0) return;
      yield;
    }
  }

  aside(move: Move) {
    this.background.push(move);
  }

  private *walk(d: Doll, x: number, errand: number): Move {
    let step = 0;
    while (Math.abs(d.x - x) > 2 && !d.held && d.errand === errand) {
      const dir = Math.sign(x - d.x);
      d.look = dir;
      d.x += dir * Math.min(Math.abs(x - d.x), 205 * this.dt);
      step += this.dt * 9;
      d.stride = Math.sin(step) * 15;
      d.hop = Math.abs(Math.cos(step)) * 1.6;
      d.tilt = dir * 1.5;
      yield;
    }
    d.stride = 0;
    if (!d.held) {
      d.hop = 0;
      d.tilt = 0;
    }
  }

  private *moveLift(y: number, speed: number, rider?: Doll): Move {
    while (Math.abs(this.lift.y - y) > 2) {
      const gap = y - this.lift.y;
      this.lift.y += Math.sign(gap) * Math.min(Math.abs(gap), speed * this.dt);
      if (rider) rider.y = this.lift.y;
      yield;
    }
    this.lift.y = y;
  }

  private *ride(d: Doll, floor: number, errand: number): Move {
    while (this.lift.busy) yield;
    if (d.held || d.errand !== errand) return;
    this.lift.busy = true;
    yield* this.moveLift(FLOORS[d.floor]!, 620);
    // They may have been picked up, or sent elsewhere, while the lift was coming.
    if (!d.held && Math.abs(d.x - LIFT_X) < 4) {
      d.riding = true;
      d.look = 0;
      yield* this.moveLift(FLOORS[floor]!, 330, d);
      d.floor = floor;
      d.y = FLOORS[floor]!;
      d.riding = false;
    }
    this.lift.busy = false;
  }

  /** Get there however it takes, including after being picked up and dropped. */
  *goTo(name: DollName, floor: number, x: number): Move {
    const d = this.dolls[name];
    while (d.riding) yield;
    const errand = ++d.errand;
    while (
      d.errand === errand &&
      (d.held || d.falling || d.floor !== floor || Math.abs(d.x - x) > 2)
    ) {
      if (!d.held && !d.falling) {
        if (d.floor === floor) yield* this.walk(d, x, errand);
        else {
          yield* this.walk(d, LIFT_X, errand);
          if (!d.held && d.errand === errand && Math.abs(d.x - LIFT_X) < 4) {
            yield* this.ride(d, floor, errand);
          }
        }
      }
      yield;
    }
  }

  sendHome(...names: DollName[]) {
    for (const name of names) this.aside(this.goTo(name, ...HOME[name]));
  }

  take(name: DollName, prop: PropName) {
    Object.assign(this.props[prop], { on: true, by: name });
  }

  putAway(...names: PropName[]) {
    for (const name of names) Object.assign(this.props[name], { on: false, by: null });
  }

  /** A prop travels through the air from where it is to a point. */
  *toss(prop: PropName, x: number, y: number, height: number, ms = 520): Move {
    const p = this.props[prop];
    p.by = null;
    const from = { x: p.x, y: p.y };
    yield* this.tween(ms, (t) => {
      const e = smooth(t);
      p.x = from.x + (x - from.x) * e;
      p.y = from.y + (y - from.y) * e - Math.sin(t * Math.PI) * height;
    });
  }

  /** Both walk to the spot, then the prop passes from one pair of hands to the other. */
  *handOver(
    prop: PropName,
    from: DollName,
    to: DollName,
    floor: number,
    x: number,
    side: 1 | -1,
  ): Move {
    yield* this.together(this.goTo(to, floor, x), this.goTo(from, floor, x + side * 66));
    const giver = this.dolls[from];
    const taker = this.dolls[to];
    const right = taker.x > giver.x;
    giver.look = right ? 1 : -1;
    taker.look = -giver.look;
    giver.arms = right ? "reachR" : "reachL";
    taker.arms = right ? "reachL" : "reachR";
    yield* this.wait(280);
    yield* this.toss(prop, taker.x, taker.y - HANDS, 12);
    this.props[prop].by = to;
    giver.arms = "idle";
    taker.arms = "idle";
    yield* this.wait(240);
  }

  *speak(who: DollName, line: string): Move {
    const say = line.charAt(0).toUpperCase() + line.slice(1);
    this.lastLine = say;
    this.show({ who, say, room: roomOf(this.dolls[who]) });
    yield* this.wait(1100 + Math.min(say.length, 110) * 40);
    this.show({ who: null, say: null });
  }

  *hop(...names: DollName[]): Move {
    const one = function* (stage: Stage, name: DollName, late: number): Move {
      const d = stage.dolls[name];
      yield* stage.wait(late);
      for (let i = 0; i < 2; i++) {
        yield* stage.tween(320, (p) => {
          d.jump = Math.sin(p * Math.PI) * 18;
        });
      }
      d.jump = 0;
    };
    yield* this.together(...names.map((name, i) => one(this, name, i * 80)));
  }

  /** A find arrives through the attic window and lands in the Scout's crate. */
  planeIn(landed: () => void) {
    const slot = this.planes.findIndex((p) => !p);
    if (slot < 0) return landed();
    const stage = this;
    this.aside(
      (function* (): Move {
        const plane: Flying = { x: 1460, y: 90, turn: 0 };
        stage.planes[slot] = plane;
        const top = 60 + slot * 8;
        yield* stage.tween(1050, (p) => {
          const scout = stage.dolls.scout;
          plane.x = 1460 + (scout.x + 4 - 1460) * p;
          plane.y = top + (scout.y - HANDS - 12 - top) * p * p - Math.sin(p * Math.PI) * 24;
          plane.turn = Math.sin(p * Math.PI * 2) * 14 - 8;
        });
        stage.planes[slot] = null;
        landed();
      })(),
    );
  }

  *planesLanded(): Move {
    while (this.planes.some(Boolean)) yield;
  }

  /** A card goes down the brass tube to the archive: one for every event. */
  file(name: DollName) {
    const slot = this.cards.findIndex((c) => !c);
    if (this.fast || slot < 0) return;
    const stage = this;
    const d = this.dolls[name];
    this.aside(
      (function* (): Move {
        const card: Flying = { x: d.x, y: d.y - 100, turn: 0 };
        stage.cards[slot] = card;
        const start = { ...card };
        const mouth = FLOORS[Math.min(d.floor, 2)]! - 142;
        yield* stage.tween(420, (p) => {
          card.x = start.x + (752 - start.x) * smooth(p);
          card.y = start.y + (mouth - start.y) * smooth(p);
        });
        yield* stage.tween(650, (p) => {
          card.y = mouth + (712 - mouth) * p * p;
        });
        yield* stage.tween(240, (p) => {
          card.x = 752 + 70 * p;
          card.y = 712 + 34 * p;
        });
        stage.cards[slot] = null;
      })(),
    );
  }

  // ── Picking dolls up ──────────────────────────────────────────────────────

  carry(name: DollName, x: number, y: number) {
    const d = this.dolls[name];
    if (d.riding) return;
    d.held = true;
    d.hop = 0;
    d.x = clamp(x, 285, 1090);
    d.y = clamp(y, 210, FLOORS[3]);
  }

  /** Let go: they fall to the floor below, never into the lift shaft. */
  drop(name: DollName) {
    const d = this.dolls[name];
    if (!d.held) return;
    let floor = FLOORS.findIndex((y) => y >= d.y - 8);
    if (floor < 0) floor = 3;
    if (Math.abs(d.x - LIFT_X) < 46) d.x = d.x < LIFT_X ? 630 : 750;
    d.held = false;
    d.falling = true;
    d.tilt = 0;
    const from = d.y;
    const to = FLOORS[floor]!;
    const stage = this;
    this.aside(
      (function* (): Move {
        yield* stage.tween(Math.max(80, Math.sqrt(Math.abs(to - from)) * 34), (p) => {
          d.y = from + (to - from) * p * p;
        });
        d.floor = floor;
        d.falling = false;
      })(),
    );
  }
}
