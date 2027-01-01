"use client";

import { ApprovalCard, openQuestion } from "@/app/runs/[id]/ApprovalCard";
import { DecisionCard, HandoffCard } from "@/app/runs/[id]/EventLog";
import { OtherFinds } from "@/app/runs/[id]/OtherFinds";
import { ProductCard } from "@/app/runs/[id]/ProductCard";
import { DownloadRecord, Entries, RunCost, StepStrip, Took } from "@/app/runs/[id]/Steps";
import { TrickCard } from "@/app/runs/[id]/TrickCard";
import { isStaged, money, summarize } from "@/lib/events";
import { STEPS, STEP_NAMES, type StepId, runSteps } from "@/lib/steps";
import type { Event, RuleVerdict } from "@openhouse/schema";
import {
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Backdrop } from "./Backdrop";
import { Front, centreOnDoor } from "./Front";
import { Doll, ELBOW_Y, Portrait, SHOULDER } from "./art/Doll";
import { GILT, INK, SHELL } from "./art/draw";
import { Director } from "./director";
import styles from "./house.module.css";
import {
  DOLLS,
  type DollName,
  PROPS,
  type PropName,
  ROOMS,
  type Room,
  Stage,
  WORLD,
} from "./stage";

const CAST: Record<DollName, { name: string; job: string; never: string }> = {
  scout: {
    name: "Scout",
    job: "Searches live shops for things that fit the request.",
    never: "Never states a price. Our code reads each one from the shop.",
  },
  analyst: {
    name: "Analyst",
    job: "Compares the finds, picks one and says why.",
    never: "Never buys anything.",
  },
  treasurer: {
    name: "Treasurer",
    job: "Checks the price with the shop itself, then goes to the till or brings you the link.",
    never: "Never pays without the Guardian’s permission.",
  },
  guardian: {
    name: "Guardian",
    job: "Looks the price up again and runs seven checks before money can move.",
    never: "Never takes an agent’s word for a price.",
  },
  concierge: {
    name: "Concierge",
    job: "Comes to you when a person is needed.",
    never: "Never answers for you.",
  },
};

const LIGHT: Record<RuleVerdict | "off", string> = {
  off: "#564a5c",
  pass: "#8fd694",
  warn: "#f3d06b",
  needs_approval: "#f0913a",
  fail: "#e5534b",
  not_applicable: "#8f869b",
};

const ROOM_ART: Record<Room, { shape: string; lamp: [x: number, y: number]; label: string }> = {
  attic: {
    shape: "M250 117 H650 V285 H250 Z M730 117 H1130 V285 H730 Z",
    lamp: [492, 127],
    label: "Lookout",
  },
  study: { shape: "M250 297 H650 V465 H250 Z", lamp: [510, 307], label: "Study" },
  hall: { shape: "M730 297 H1130 V465 H730 Z", lamp: [930, 307], label: "Hall" },
  counting: {
    shape: "M250 477 H650 V645 H250 Z",
    lamp: [528, 487],
    label: "Counting room",
  },
  porch: {
    shape: "M730 477 H1130 V645 H730 Z",
    lamp: [926, 487],
    label: "Front hall",
  },
};

function Lamp({ room, dark, onSwitch }: { room: Room; dark: boolean; onSwitch: () => void }) {
  const {
    lamp: [x, y],
    label,
  } = ROOM_ART[room];
  return (
    // biome-ignore lint/a11y/useSemanticElements: an HTML button can't sit inside an SVG drawing
    <g
      role="button"
      tabIndex={0}
      aria-pressed={!dark}
      aria-label={`${label} lamp`}
      className={styles.lamp}
      onClick={onSwitch}
      onKeyDown={(e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        onSwitch();
      }}
    >
      <rect x={x - 24} y={y - 8} width="48" height="46" fill="transparent" />
      {!dark && <circle cx={x} cy={y + 14} r="34" fill="url(#halo)" />}
      <path d={`M${x} ${y - 1} V${y + 4}`} stroke={INK} strokeWidth="1.5" />
      <path
        d={`M${x - 19} ${y + 16} Q${x - 16} ${y + 3} ${x} ${y + 2} Q${x + 16} ${y + 3} ${x + 19} ${y + 16} Z`}
        fill={dark ? "#b08a5e" : "#f0c98c"}
      />
      <path
        d={`M${x - 19} ${y + 16} Q${x - 16} ${y + 3} ${x} ${y + 2} Q${x + 16} ${y + 3} ${x + 19} ${y + 16} Z`}
        fill="url(#rattan)"
        opacity=".6"
      />
      <ellipse cx={x} cy={y + 16} rx="17" ry="2.6" fill={dark ? "#7a6250" : "#fff4cf"} />
    </g>
  );
}

const PROP_ART: Record<Exclude<PropName, "crate" | "tag">, ReactNode> = {
  letter: (
    <>
      <rect x="-18" y="-12" width="36" height="24" fill="#fff6ea" />
      <path d="M-18 -12 L0 3 L18 -12" fill="none" stroke="#a89680" strokeWidth="1.5" />
      <circle cy="2" r="4" fill="#e2614f" />
    </>
  ),
  link: (
    <>
      <rect x="-18" y="-12" width="36" height="24" fill={GILT} />
      <path d="M-18 -12 L0 3 L18 -12" fill="none" stroke="#7a5520" strokeWidth="1.5" />
      <circle cy="2" r="4" fill="#2a9a98" />
    </>
  ),
  coin: (
    <>
      <circle r="11" fill="#9c6f2c" />
      <circle cx="-1" cy="-1" r="10" fill={GILT} />
      <circle cx="-1" cy="-1" r="6.5" fill="none" stroke="#9c6f2c" />
    </>
  ),
  parcel: (
    <>
      <rect x="-19" y="-15" width="38" height="31" fill="#9a6a41" />
      <path d="M0 -15 V16 M-19 0 H19" stroke="#efe3d2" strokeWidth="2" />
      <path
        d="M0 -15 q-12 -10 -10 -1 q2 4 10 1 q12 -10 10 -1 q-2 4 -10 1"
        fill="none"
        stroke="#efe3d2"
        strokeWidth="2"
      />
      <rect x="-19" y="-15" width="38" height="31" fill="url(#wood)" />
    </>
  ),
};

/** Where each arm turns: broad shoulders are further out. */
const joints = Object.fromEntries(
  DOLLS.map((name) => {
    const x = SHOULDER.x + (name === "guardian" ? 1.6 : 0);
    return [
      name,
      [
        ["left", -x],
        ["right", x],
      ],
    ];
  }),
) as Record<DollName, [side: "left" | "right", x: number][]>;

const AWAY = "translate(-900 -900)";

/** Runs the show: owns the stage and director, and moves the drawing each frame. */
function useShow(events: readonly Event[], opened: boolean) {
  const root = useRef<HTMLDivElement>(null);
  const [show] = useState(() => {
    const listeners = new Set<() => void>();
    let version = 0;
    const stage = new Stage(() => {
      version++;
      for (const l of listeners) l();
    });
    return {
      stage,
      director: new Director(stage),
      subscribe: (l: () => void) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
      version: () => version,
    };
  });
  useSyncExternalStore(show.subscribe, show.version, () => 0);

  const [playing, setPlaying] = useState(true);
  const [fast, setFast] = useState(false);
  const controls = useRef({ playing, fast, opened });
  controls.current = { playing, fast, opened };
  // Only a run that is happening now has anything to keep up with. One that had
  // already finished when the page opened is a replay, and plays at its own pace.
  const live = useRef<boolean | null>(null);

  useEffect(() => {
    show.director.script = events;
    const last = events.at(-1);
    if (last) live.current ??= last.type !== "run.completed" && last.type !== "run.blocked";
  }, [events, show]);

  useEffect(() => {
    const box = root.current;
    if (!box) return;
    const { stage, director } = show;
    const parts = new Map<string, Element>();
    for (const el of box.querySelectorAll("[data-scene] [data-part]")) {
      parts.set(el.getAttribute("data-part") ?? "", el);
    }
    const move = (part: string, transform: string) =>
      parts.get(part)?.setAttribute("transform", transform);
    const bubble = box.querySelector<HTMLElement>("[data-bubble]");
    const scroller = box.querySelector<HTMLElement>("[data-scroller]");
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
    let hold = 0;
    let focus = 690;
    let scroll: number | null = null;
    centreOnDoor(scroller);

    const draw = (dt: number, now: number) => {
      const still = calm.matches;
      stage.pose(dt, now, still);
      for (const name of DOLLS) {
        const d = stage.dolls[name];
        move(`doll_${name}`, `translate(${d.x.toFixed(1)} ${d.y.toFixed(1)})`);
        move(
          `body_${name}`,
          `translate(0 ${(-d.hop - d.jump).toFixed(1)}) rotate(${d.tilt.toFixed(1)})`,
        );
        move(`face_${name}`, `translate(${d.look * 1.7} 0)`);
        for (const [side, x] of joints[name]) {
          const [arm, elbow] = side === "left" ? [d.left, d.leftElbow] : [d.right, d.rightElbow];
          const leg = side === "left" ? d.stride : -d.stride;
          move(`${side}_${name}`, `rotate(${arm.toFixed(1)} ${x} ${SHOULDER.y})`);
          move(`${side}fore_${name}`, `rotate(${elbow.toFixed(1)} ${x} ${ELBOW_Y})`);
          move(`${side}leg_${name}`, `rotate(${leg.toFixed(1)} 0 -68)`);
        }
      }
      for (const name of PROPS) {
        const p = stage.props[name];
        move(`prop_${name}`, p.on ? `translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})` : AWAY);
      }
      stage.planes.forEach((p, i) =>
        move(`plane_${i}`, p ? `translate(${p.x} ${p.y}) rotate(${p.turn})` : AWAY),
      );
      stage.cards.forEach((c, i) => move(`card_${i}`, c ? `translate(${c.x} ${c.y})` : AWAY));
      move("lift", `translate(0 ${stage.lift.y})`);
      parts.get("rope")?.setAttribute("y2", String(stage.lift.y - 160));
      move("door", `translate(1144 0) scale(${0.1 + 0.9 * stage.door} 1)`);
      move("phone", `rotate(${stage.ringing && !still ? Math.sin(now * 45) * 8 : 0} 860 402)`);

      const speaker = stage.view.who ? stage.dolls[stage.view.who] : null;
      if (speaker) focus = speaker.x;
      if (bubble && speaker) {
        const x = (speaker.x / WORLD.width) * 100;
        bubble.style.left = `${Math.max(12, Math.min(88, x))}%`;
        bubble.style.top = `${((speaker.y - 148) / WORLD.height) * 100}%`;
      }
      // On a narrow screen the house is wider than the window: follow the talk.
      if (scroller && controls.current.playing && scroller.scrollWidth > scroller.clientWidth + 4) {
        const most = scroller.scrollWidth - scroller.clientWidth;
        const want = (focus / WORLD.width) * scroller.scrollWidth - scroller.clientWidth / 2;
        const to = Math.max(0, Math.min(most, want));
        scroll ??= scroller.scrollLeft;
        scroll += (to - scroll) * (still ? 1 : Math.min(1, dt * 3));
        if (!director.done) scroller.scrollLeft = scroll;
      }
    };

    let last = performance.now();
    let frame = 0;
    const loop = (now: number) => {
      frame = requestAnimationFrame(loop);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const { playing, fast, opened } = controls.current;
      if (playing && opened) {
        const speed = fast ? 2.5 : live.current ? director.pace : 1;
        if (!calm.matches) director.tick(dt * speed);
        else {
          // Reduced motion: cut from one finished scene to the next.
          hold -= dt * speed;
          if (hold <= 0 && director.played < director.script.length) {
            director.cut();
            hold = stage.lastLine ? 3.2 : 0.5;
          }
        }
      }
      draw(dt, now / 1000);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [show]);

  return { root, show, playing, setPlaying, fast, setFast, live };
}

type Panel =
  | { kind: "doll"; name: DollName }
  | { kind: "step"; id: StepId }
  | { kind: "record" }
  | { kind: "ending" }
  | null;

export function House({
  events,
  connected,
  header,
}: { events: Event[]; connected: boolean; header: ReactNode }) {
  const [opened, setOpened] = useState(false);
  const { root, show, playing, setPlaying, fast, setFast, live } = useShow(events, opened);
  const { stage, director } = show;
  const view = stage.view;
  const [panel, setPanel] = useState<Panel>(null);
  const [dark, setDark] = useState<Partial<Record<Room, boolean>>>({});
  const grip = useRef<{
    name: DollName;
    dx: number;
    dy: number;
    x: number;
    y: number;
    moved: boolean;
  } | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const done = director.done;

  // The front swings open once there is something to see.
  const ready = events.length > 0;
  useEffect(() => {
    if (!ready) return;
    const t = setTimeout(() => setOpened(true), 900);
    return () => clearTimeout(t);
  }, [ready]);

  // The ending is the point of the run, so it shows itself once.
  useEffect(() => {
    if (done) setPanel((p) => p ?? { kind: "ending" });
  }, [done]);

  // The clock is running, so the card doesn't wait for the dolls to catch up, and
  // the dolls skip ahead to the moment the Guardian asks.
  const asked = openQuestion(events);
  const askedAt = asked?.seq;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each question, not each event
  useEffect(() => {
    if (askedAt === undefined || !opened) return;
    if (director.played < events.length - 2) director.seek(events.length - 2);
  }, [askedAt, opened]);

  function pointAt(e: PointerEvent): { x: number; y: number } {
    const m = svg.current?.getScreenCTM();
    if (!m) return { x: 0, y: 0 };
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return { x: p.x, y: p.y };
  }
  function grab(name: DollName, e: PointerEvent) {
    const p = pointAt(e);
    const d = stage.dolls[name];
    grip.current = { name, dx: d.x - p.x, dy: d.y - p.y, ...p, moved: false };
    svg.current?.setPointerCapture(e.pointerId);
  }
  function drag(e: PointerEvent) {
    const g = grip.current;
    if (!g) return;
    const p = pointAt(e);
    if (!g.moved && Math.hypot(p.x - g.x, p.y - g.y) < 7) return;
    g.moved = true;
    stage.carry(g.name, p.x + g.dx, p.y + g.dy);
  }
  function release() {
    const g = grip.current;
    grip.current = null;
    if (!g) return;
    if (g.moved) stage.drop(g.name);
    else setPanel({ kind: "doll", name: g.name });
  }
  function seek(to: number) {
    director.seek(to);
    // Going back is asking to watch, so it no longer hurries.
    if (to < director.script.length) live.current = false;
    if (to < events.length) setPanel((p) => (p?.kind === "ending" ? null : p));
  }

  const brief = events.find((e) => e.type === "run.created")?.payload.brief_text;
  const latest = events[director.played - 1];
  const caption = !ready
    ? connected
      ? "Waiting for the first event."
      : "Connecting to the run."
    : done
      ? "The end. Pick up a doll, switch off a lamp, or drag the timeline back."
      : (stage.lastLine ?? (latest ? summarize(latest) : "The house is opening."));
  const last = events.at(-1);
  const over = last?.type === "run.completed" || last?.type === "run.blocked";
  // Only what has been acted out so far, so the strip and the dolls agree.
  const shown = events.slice(0, director.filed);
  const steps = runSteps(shown);
  /** Go back to where a step began, and play from there. */
  function watch(id: StepId) {
    const first = steps[STEPS.indexOf(id)]?.events[0];
    if (!first) return;
    setPanel(null);
    seek(events.indexOf(first));
    setPlaying(true);
  }
  const thinking = opened && !done && !asked && director.filed >= events.length && !view.say;

  return (
    <div ref={root} className={styles.house}>
      <div data-scroller className={styles.scroller}>
        <div className={styles.world}>
          <Backdrop />
          <svg
            ref={svg}
            viewBox={`0 0 ${WORLD.width} ${WORLD.height}`}
            className={styles.scene}
            data-scene
            // biome-ignore lint/a11y/useSemanticElements: a fieldset can't be an SVG drawing
            role="group"
            aria-label="A beach house, open at the front. Five dolls act out the run. The same events are listed in the log."
            onPointerMove={drag}
            onPointerUp={release}
            onPointerCancel={release}
          >
            {view.pins.map((pin, i) => (
              <g
                key={pin.id}
                transform={`translate(${290 + (i % 4) * 40.5} ${323 + Math.floor(i / 4) * 38})`}
                className={styles.pin}
                opacity={pin.state === "passed" ? 0.42 : 1}
              >
                <rect
                  width="38"
                  height="35"
                  fill={pin.state === "chosen" ? "#ffd27a" : "#fff6ea"}
                />
                <circle cx="19" cy="4" r="2.2" fill="#e2614f" />
                <text
                  x="19"
                  y="23"
                  textAnchor="middle"
                  fontSize={pin.price.length > 6 ? 8.5 : 10}
                  fontWeight="700"
                  fill={INK}
                >
                  {pin.price}
                </text>
              </g>
            ))}

            <g transform="translate(386 494)">
              <rect width="98" height="46" fill={GILT} />
              <rect x="5" y="5" width="88" height="36" fill="#fff6ea" />
              <text
                x="49"
                y="30"
                textAnchor="middle"
                fontSize="19"
                fill={INK}
                className={styles.display}
              >
                {view.shopPrice}
              </text>
            </g>

            {view.lights.map((verdict, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: seven fixed lamps, never reordered
              <g key={i}>
                {verdict && (
                  <circle cx={974 + i * 19.4} cy="494" r="10" fill={LIGHT[verdict]} opacity=".28" />
                )}
                <circle cx={974 + i * 19.4} cy="494" r="5" fill={LIGHT[verdict ?? "off"]} />
              </g>
            ))}

            {/* biome-ignore lint/a11y/useSemanticElements: an HTML button can't sit inside an SVG drawing */}
            <g
              role="button"
              tabIndex={0}
              aria-label={`Open the record: ${director.filed} events`}
              className={styles.lamp}
              onClick={() => setPanel({ kind: "record" })}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") setPanel({ kind: "record" });
              }}
            >
              <rect x="808" y="686" width="290" height="110" fill="transparent" />
              <text
                x="946"
                y="754"
                textAnchor="middle"
                fontSize="36"
                fill={INK}
                className={styles.display}
              >
                {director.filed}
              </text>
              <text x="976" y="737" fontSize="14" fontWeight="600" fill={INK}>
                events on
              </text>
              <text x="976" y="755" fontSize="14" fontWeight="600" fill={INK}>
                the record
              </text>
            </g>

            <line
              data-part="rope"
              x1="690"
              y1="117"
              x2="690"
              y2="521"
              stroke={GILT}
              strokeWidth="2"
            />
            <g data-part="lift" transform="translate(0 645)">
              <path d="M656 0 V-134 Q690 -164 724 -134 V0 Z" fill="#8a5f4c" />
              <path d="M656 0 V-134 Q690 -164 724 -134 V0 Z" fill="url(#pool)" />
              <path
                d="M656 0 V-134 Q690 -164 724 -134 V0"
                fill="none"
                stroke={GILT}
                strokeWidth="3"
              />
              <rect x="652" y="-4" width="76" height="6" fill={GILT} />
            </g>

            <g data-part="phone" transform="rotate(0 860 402)">
              <path d="M846 405 L850 390 H870 L874 405 Z" fill={INK} />
              <circle cx="860" cy="398" r="4.5" fill={GILT} />
              <path
                d="M842 389 Q860 376 878 389 L875 394 Q870 388 865 388 H855 Q850 388 845 394 Z"
                fill={INK}
              />
            </g>

            {ROOMS.map((room) => (
              <path
                key={room}
                d={ROOM_ART[room].shape}
                fill="url(#pool)"
                pointerEvents="none"
                className={styles.light}
                opacity={dark[room] ? 0 : view.room === room ? 0.95 : 0.55}
              />
            ))}

            <g data-part="door" transform="translate(1144 0) scale(.1 1)">
              <rect y="500" width="72" height="145" fill="#2a9a98" />
              <rect y="500" width="72" height="145" fill="url(#cloth)" />
              <path d="M9 511 H63 V634 H9 Z" fill="none" stroke="#15595c" strokeWidth="2.5" />
              <path d="M56 562 v22" stroke={GILT} strokeWidth="4" strokeLinecap="round" />
            </g>

            {DOLLS.map((name) => (
              <g
                key={name}
                data-part={`doll_${name}`}
                className={styles.doll}
                onPointerDown={(e) => grab(name, e)}
              >
                <ellipse cx="4" cy="-1" rx="25" ry="5" fill="url(#contact)" />
                <rect x="-20" y="-144" width="40" height="146" fill="transparent" />
                <g data-part={`body_${name}`}>
                  <Doll name={name} />
                </g>
              </g>
            ))}

            <g pointerEvents="none">
              {(Object.keys(PROP_ART) as (keyof typeof PROP_ART)[]).map((name) => (
                <g key={name} data-part={`prop_${name}`} transform={AWAY}>
                  {PROP_ART[name]}
                </g>
              ))}
              <g data-part="prop_crate" transform={AWAY}>
                <rect x="-25" y="-10" width="50" height="22" fill="#9a6a41" />
                <path d="M-25 1 H25" stroke="#5f3a1e" strokeWidth="1.5" />
                <rect x="-25" y="-10" width="50" height="22" fill="url(#wood)" />
                <text
                  y="7"
                  textAnchor="middle"
                  fontSize="16"
                  fill="#fff6e4"
                  className={styles.display}
                >
                  {view.crate || ""}
                </text>
              </g>
              <g data-part="prop_tag" transform={AWAY}>
                <path d="M-26 0 L-16 -12 H28 V12 H-16 Z" fill="#fff6ea" stroke="#a89680" />
                <circle cx="-16" r="3" fill={GILT} />
                <text x="8" y="4.5" textAnchor="middle" fontSize="12" fontWeight="700" fill={INK}>
                  {view.tag}
                </text>
              </g>
              {stage.planes.map((_, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a fixed pool of planes
                <g key={i} data-part={`plane_${i}`} transform={AWAY}>
                  <path d="M15 2 L-15 -9 L-4 10 L1 4 Z" fill="#fff6e4" />
                  <path d="M1 4 L-15 -9 L-1 12 Z" fill="#c9bca9" />
                </g>
              ))}
              {stage.cards.map((_, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a fixed pool of cards
                <g key={i} data-part={`card_${i}`} transform={AWAY}>
                  <rect x="-9" y="-6" width="18" height="12" fill="#fff6ea" />
                  <path d="M-5 -1 H5 M-5 3 H2" stroke="#e2614f" strokeWidth="1.5" />
                </g>
              ))}
              {ROOMS.map((room) => (
                <g key={room}>
                  <path d={ROOM_ART[room].shape} fill="url(#corners)" />
                  <path
                    d={ROOM_ART[room].shape}
                    fill="#1c1830"
                    className={styles.light}
                    opacity={dark[room] ? 0.7 : 0}
                  />
                </g>
              ))}
            </g>
            {ROOMS.map((room) => (
              <Lamp
                key={room}
                room={room}
                dark={dark[room] ?? false}
                onSwitch={() => setDark((d) => ({ ...d, [room]: !d[room] }))}
              />
            ))}
          </svg>

          <Front opened={opened} />

          <div data-bubble className={styles.bubble} hidden={!view.say}>
            {view.say}
          </div>
        </div>
      </div>

      <div className={styles.top}>{header}</div>

      {asked ? (
        <aside className={`${styles.panel} ${styles.question}`} aria-label="Question for you">
          <ApprovalCard key={asked.payload.approval_id} asked={asked} events={events} />
        </aside>
      ) : panel ? (
        <aside className={styles.panel} aria-label="Details">
          <button type="button" className={styles.close} onClick={() => setPanel(null)}>
            Close
          </button>
          <PanelBody panel={panel} events={shown} onWatch={watch} />
        </aside>
      ) : null}

      <StepStrip
        steps={steps}
        open={panel?.kind === "step" ? panel.id : null}
        onOpen={(id) =>
          setPanel(panel?.kind === "step" && panel.id === id ? null : { kind: "step", id })
        }
      />
      <footer className={styles.dock}>
        <div className={styles.story}>
          <h1>{brief ?? "Open House"}</h1>
          <p aria-live="polite">
            {caption}
            {thinking && <span className={styles.thinking}> Working on the next step.</span>}
          </p>
        </div>
        <div className={styles.transport}>
          <button
            type="button"
            className={styles.primary}
            disabled={!ready}
            onClick={() => {
              if (done) {
                setPanel(null);
                seek(0);
                setPlaying(true);
              } else setPlaying(!playing);
            }}
          >
            {done ? "Play again" : playing ? "Pause" : "Play"}
          </button>
          {over && !done && (
            <button type="button" onClick={() => seek(events.length)}>
              Skip to the end
            </button>
          )}
          <button type="button" aria-pressed={fast} onClick={() => setFast(!fast)}>
            Fast
          </button>
          <input
            type="range"
            aria-label="Timeline"
            aria-valuetext={
              director.played ? summarize(events[director.played - 1]!) : "Before the first event"
            }
            min={0}
            max={Math.max(1, events.length)}
            value={director.played}
            disabled={!ready}
            style={
              {
                "--at": `${(director.played / Math.max(1, events.length)) * 100}%`,
              } as CSSProperties
            }
            onChange={(e) => {
              setOpened(true);
              seek(Number(e.target.value));
            }}
          />
        </div>
        <fieldset className={styles.cast}>
          <legend className="sr-only">Meet the dolls</legend>
          {DOLLS.map((name) => (
            <button key={name} type="button" onClick={() => setPanel({ kind: "doll", name })}>
              <span>
                <Portrait name={name} />
              </span>
              {CAST[name].name}
            </button>
          ))}
        </fieldset>
      </footer>
    </div>
  );
}

function PanelBody({
  panel,
  events,
  onWatch,
}: { panel: NonNullable<Panel>; events: Event[]; onWatch: (id: StepId) => void }) {
  if (panel.kind === "ending") {
    return (
      <>
        <Ending events={events} />
        <RunCost events={events} />
        <DownloadRecord events={events} />
      </>
    );
  }
  if (panel.kind === "step") return <StepDetail id={panel.id} events={events} onWatch={onWatch} />;
  if (panel.kind === "record") {
    return (
      <>
        <h2>The record</h2>
        <p>Every step is written down as it happens. Open any line to see the exact entry.</p>
        <RunCost events={events} />
        <DownloadRecord events={events} />
        <Entries
          events={events}
          empty="Nothing yet. Every step sends a card down the brass tube to here."
        />
      </>
    );
  }
  const { name, job, never } = CAST[panel.name];
  // The concierge brings the person's answer, so those events belong here too.
  const mine = events.filter(
    (e) => e.actor === panel.name || (panel.name === "concierge" && e.actor === "human"),
  );
  const decision = mine.find((e) => e.type === "analyst.decided" || e.type === "analyst.declined");
  return (
    <>
      <h2>{name}</h2>
      <p>{job}</p>
      <p className={styles.never}>{never}</p>
      {decision && <DecisionCard event={decision} />}
      <h3>In this run</h3>
      <Entries events={mine} empty="Nothing so far." />
      <Rules events={mine} />
    </>
  );
}

/** Each rule the Guardian checked, and what it found. The last look, if there were two. */
function Rules({ events }: { events: Event[] }) {
  const last = events.findLast((e) => e.type === "guardian.evaluated");
  if (!last) return null;
  return (
    <ul className={styles.rules}>
      {last.payload.rules.map((r) => (
        <li key={r.rule}>
          <i style={{ background: LIGHT[r.verdict] }} />
          <span>
            <b>
              {r.rule.replaceAll("_", " ")}: {r.verdict.replaceAll("_", " ")}
            </b>
            {r.detail}
          </span>
        </li>
      ))}
    </ul>
  );
}

function StepDetail({
  id,
  events,
  onWatch,
}: { id: StepId; events: Event[]; onWatch: (id: StepId) => void }) {
  const step = runSteps(events)[STEPS.indexOf(id)];
  if (!step?.events.length) return <p>This step hasn’t happened yet.</p>;
  const decision = step.events.find(
    (e) => e.type === "analyst.decided" || e.type === "analyst.declined",
  );
  return (
    <>
      <h2>{STEP_NAMES[id].title}</h2>
      <p>{STEP_NAMES[id].does}</p>
      <p className={styles.never}>{step.result}</p>
      <Took step={step} />
      <button type="button" className={styles.clear} onClick={() => onWatch(id)}>
        Watch this step
      </button>
      {decision && <DecisionCard event={decision} />}
      <Rules events={step.events} />
      <h3>On the record</h3>
      <Entries events={step.events} empty="Nothing so far." />
    </>
  );
}

function Ending({ events }: { events: Event[] }) {
  // The purchase is beside the point of a staged run, and its shops don't exist.
  if (isStaged(events) && events.at(-1)?.type.startsWith("run."))
    return <TrickCard events={events} />;
  const handoff = events.find((e) => e.type === "treasurer.checkout_handed_off");
  const check = events.find((e) => e.type === "treasurer.store_checked");
  const last = events.at(-1);
  if (last?.type === "run.blocked") {
    return (
      <>
        <h2>Nothing was bought</h2>
        {last.payload.blocked_by === "error" ? (
          // Written for a developer, so it is there to open rather than to read.
          <>
            <p>Something went wrong on our side, so the run stopped.</p>
            <details className={styles.details}>
              <summary>Technical details</summary>
              {last.payload.reason}
            </details>
          </>
        ) : (
          <p className={styles.sentence}>{last.payload.reason}</p>
        )}
        <OtherFinds events={events} open />
      </>
    );
  }
  if (last?.type !== "run.completed") return <p>The run is still going.</p>;
  return (
    <>
      <h2>{handoff ? "Your turn" : "Bought, in the test shop"}</h2>
      <ProductCard events={events} quantity={last.payload.quantity} />
      <p>{money(last.payload.amount)}</p>
      {handoff ? (
        <HandoffCard handoff={handoff.payload} check={check?.payload} />
      ) : (
        <p>This was a practice purchase. No real money moved.</p>
      )}
      <OtherFinds events={events} open />
    </>
  );
}
