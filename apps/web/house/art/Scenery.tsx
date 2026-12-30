import { type ReactNode, memo } from "react";
import { Landscape } from "./Landscape";
import { BRONZE, GILT, INK, OAK, SHELL, TEAK, r1, scatter, times } from "./draw";

// The house, cut open. Nothing here ever moves, so it is drawn once, on its own layer.

const Contact = ({ x, y, rx }: { x: number; y: number; rx: number }) => (
  <ellipse cx={x} cy={y} rx={rx * 1.2} ry="6" fill="url(#contact)" />
);

type Floor = "oak" | "terrazzo";

function Shell({
  x,
  top,
  wall,
  floor: kind = "oak",
  back,
  children,
}: {
  x: number;
  top: number;
  wall: string;
  floor?: Floor;
  back?: ReactNode;
  children?: ReactNode;
}) {
  const floor = top + 168;
  const skirting = floor - 30;
  const right = x + 400;
  const foot = (i: number, n: number) => x + (i * 400) / n;
  const far = (at: number) => x + 200 + (at - x - 200) * 0.92;
  return (
    <g>
      <rect x={x} y={top} width="400" height="168" fill={wall} />
      {back}
      <rect x={x} y={top} width="400" height="138" fill="url(#daylight)" />
      <rect
        x={x}
        y={skirting}
        width="400"
        height="30"
        fill={kind === "oak" ? "url(#boards)" : "url(#stone)"}
      />
      {kind === "terrazzo" && (
        <rect x={x} y={skirting} width="400" height="30" fill="url(#terrazzo)" opacity=".55" />
      )}
      <g stroke="#5b3622" strokeOpacity={kind === "oak" ? 0.32 : 0.14}>
        {times(17, (i) => (
          <path key={i} d={`M${r1(far(foot(i, 16)))} ${skirting} L${r1(foot(i, 16))} ${floor}`} />
        ))}
        {kind === "oak" &&
          times(16, (i) => {
            const y = skirting + 5 + ((i * 7) % 20);
            const t = (y - skirting) / 30;
            const a = far(foot(i, 16)) * (1 - t) + foot(i, 16) * t;
            const b = far(foot(i + 1, 16)) * (1 - t) + foot(i + 1, 16) * t;
            return <path key={i} d={`M${r1(a)} ${y} H${r1(b)}`} />;
          })}
      </g>
      <rect x={x} y={skirting} width="400" height="9" fill="url(#ceiling)" />
      <rect x={x} y={skirting - 6} width="400" height="6" fill={SHELL} />
      <rect x={x} y={skirting - 1} width="400" height="1.5" fill={INK} opacity=".25" />
      <path
        d={`M${x} ${top} L${x + 13} ${top + 10} V${skirting} L${x} ${floor} Z`}
        fill="#fff"
        opacity=".22"
      />
      <path
        d={`M${right} ${top} L${right - 13} ${top + 10} V${skirting} L${right} ${floor} Z`}
        fill="#3a1c2c"
        opacity=".22"
      />
      {children}
      <path d={`M${x} ${top} H${right} L${right - 13} ${top + 10} H${x + 13} Z`} fill={SHELL} />
      <rect x={x} y={top + 10} width="400" height="30" fill="url(#ceiling)" />
    </g>
  );
}

/** A window on the sea, and the patch of evening sun it throws on the floor. */
function SeaView({
  x,
  y,
  w,
  h,
  floor,
  arch,
  bars = 1,
}: { x: number; y: number; w: number; h: number; floor: number; arch?: boolean; bars?: number }) {
  const outline = (grow: number) => {
    const [l, t, r, b] = [x - grow, y - grow, x + w + grow, y + h + grow];
    const round = (r - l) / 2;
    return arch
      ? `M${l} ${b} V${t + round} A${round} ${round} 0 0 1 ${r} ${t + round} V${b} Z`
      : `M${l} ${t} H${r} V${b} H${l} Z`;
  };
  const id = `view${x}`;
  return (
    <g>
      <clipPath id={id}>
        <path d={outline(0)} />
      </clipPath>
      <path d={outline(6)} fill={INK} opacity=".18" transform="translate(3 3)" />
      <path d={outline(5)} fill={arch ? SHELL : BRONZE} />
      <g clipPath={`url(#${id})`}>
        <rect x={x} y={y} width={w} height={h} fill="url(#sky)" />
        <circle cx={x + w * 0.3} cy={y + h * 0.56} r={h * 0.5} fill="url(#sunglow)" />
        <circle cx={x + w * 0.3} cy={y + h * 0.56} r={h * 0.075} fill="#fff6d8" />
        <rect x={x} y={y + h * 0.66} width={w} height={h * 0.34} fill="url(#sea)" />
        <g stroke="#fff3cf" strokeWidth="1.2" opacity=".75">
          {times(7, (i) => {
            const wide = 3 + i * 1.6;
            return (
              <path
                key={i}
                d={`M${r1(x + w * 0.3 - wide)} ${r1(y + h * 0.69 + i * h * 0.04)} h${r1(wide * 2)}`}
              />
            );
          })}
        </g>
        <path
          d={`M${x + w * 0.5} ${y} L${x + w * 0.2} ${y + h} H${x + w * 0.42} L${x + w * 0.72} ${y} Z`}
          fill="#fff"
          opacity=".13"
        />
      </g>
      {!arch && (
        <path
          d={times(bars, (i) => `M${r1(x + ((i + 1) * w) / (bars + 1))} ${y} V${y + h}`).join("")}
          stroke={BRONZE}
          strokeWidth="3"
        />
      )}
      <path
        d={`M${x + 12} ${floor - 27} H${x + w + 12} L${x + w + 52} ${floor - 3} H${x + 44} Z`}
        fill="#ffe9b8"
        opacity=".5"
        filter="url(#soft)"
      />
    </g>
  );
}

function Leafy({
  x,
  y,
  size = 1,
  pot = SHELL,
}: { x: number; y: number; size?: number; pot?: string }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${size})`}>
      <ellipse cy="0" rx="20" ry="4" fill="url(#contact)" />
      {[-62, 58, -36, 34, -12, 14].map((turn, i) => (
        <g key={turn} transform={`translate(0 -22) rotate(${turn})`}>
          <path d="M0 0 V-34" stroke="#2f6650" strokeWidth="1.8" />
          <path
            d="M0 -26 C-15 -34 -13 -54 0 -64 C13 -54 15 -34 0 -26 Z"
            fill={["#2f6f58", "#3f8565", "#54996f"][i % 3]}
          />
          <path
            d="M0 -27 V-62 M0 -38 L-9 -45 M0 -38 L9 -45 M0 -47 L-8 -53 M0 -47 L8 -53"
            stroke="#bfe0b4"
            strokeOpacity=".5"
            strokeWidth="1"
          />
        </g>
      ))}
      <path d="M-13 -24 H13 L10 0 H-10 Z" fill={pot} />
      <path d="M-13 -24 H13 L10 0 H-10 Z" fill="url(#cloth)" />
    </g>
  );
}

function Canvas({
  x,
  y,
  w,
  h,
  children,
}: { x: number; y: number; w: number; h: number; children: ReactNode }) {
  return (
    <g>
      <rect x={x + 3} y={y + 4} width={w} height={h} fill={INK} opacity=".22" filter="url(#soft)" />
      <rect x={x} y={y} width={w} height={h} fill={OAK} />
      <rect x={x + 2.5} y={y + 2.5} width={w - 5} height={h - 5} fill="#fff4e4" />
      <svg
        x={x + 2.5}
        y={y + 2.5}
        width={w - 5}
        height={h - 5}
        viewBox="0 0 40 50"
        preserveAspectRatio="none"
      >
        <title>Abstract painting</title>
        {children}
      </svg>
    </g>
  );
}

const RoofTerrace = () => (
  <g>
    <g fill={TEAK}>
      {[520, 640, 760, 880].map((x) => (
        <rect key={x} x={x - 3} y="38" width="6" height="58" />
      ))}
    </g>
    {[575, 800].map((x) => (
      <g key={x}>
        <path d={`M${x - 26} 95 V84 H${x + 28} V95`} stroke={OAK} strokeWidth="3" fill="none" />
        <path d={`M${x - 30} 84 L${x - 22} 66 h7 l-3 13 h48 v6 Z`} fill={SHELL} />
        <rect x={x - 12} y="70" width="12" height="9" rx="3" fill="#ff8f73" />
      </g>
    ))}
    <rect x="676" y="82" width="48" height="4" rx="2" fill={SHELL} />
    <path d="M684 86 V96 M716 86 V96" stroke={OAK} strokeWidth="3" />
    <path d="M692 82 l2 -11 h6 l2 11 Z" fill="#2f8f93" />
    <Leafy x={490} y={96} size={0.7} pot="#ff9a7e" />
    <Leafy x={912} y={96} size={0.7} />
    <rect x="502" y="34" width="396" height="7" rx="1" fill={OAK} />
    <rect x="502" y="34" width="396" height="2.5" fill="#ffe2b8" opacity=".7" />
    {times(25, (i) => (
      <rect key={i} x={506 + i * 16} y="27" width="5" height="8" fill={i % 2 ? OAK : TEAK} />
    ))}
    {[520, 640, 760].map((x) => (
      <g key={x}>
        <path d={`M${x} 42 q60 22 120 0`} stroke="#4b3a33" strokeWidth="1" fill="none" />
        {times(6, (i) => {
          const t = (i + 0.5) / 6;
          const y = 42 + 44 * t * (1 - t);
          return (
            <g key={i}>
              <circle cx={r1(x + t * 120)} cy={r1(y + 3)} r="7" fill="url(#halo)" />
              <circle cx={r1(x + t * 120)} cy={r1(y + 3)} r="1.9" fill="#fff6d6" />
            </g>
          );
        })}
      </g>
    ))}
    <rect x="232" y="72" width="240" height="24" fill="#dff3f0" opacity=".3" />
    <rect x="930" y="72" width="218" height="24" fill="#dff3f0" opacity=".3" />
    <path d="M232 72 H472 M930 72 H1148" stroke={GILT} strokeWidth="2.5" />
  </g>
);

const Lookout = () => (
  <>
    <Shell x={250} top={117} wall="#f2dcc4">
      <SeaView x={276} y={140} w={190} h={92} floor={285} bars={2} />
      <Contact x={352} y={281} rx={28} />
      <g stroke={TEAK} strokeWidth="3.5" strokeLinecap="round" fill="none">
        <path d="M338 281 L352 232 L367 281 M352 232 V278" />
      </g>
      <g transform="rotate(-20 352 228)">
        <rect x="314" y="221" width="66" height="13" rx="4" fill={GILT} />
        <rect x="302" y="218" width="18" height="19" rx="3" fill={SHELL} />
        <rect x="302" y="218" width="18" height="19" rx="3" fill="url(#ceiling)" />
        <rect x="350" y="219.5" width="5" height="16" fill={TEAK} />
      </g>
      <path d="M494 178 H570" stroke={OAK} strokeWidth="5" />
      <path d="M494 181 H570" stroke={INK} strokeOpacity=".2" />
      <path d="M502 175 q-3 -14 6 -17 q10 3 7 17 Z" fill="#7fb6b0" />
      <path
        d="M526 175 q2 -11 9 -11 q7 0 9 11 Z M530 175 l3 -9 M535 175 v-10 M540 175 l-3 -9"
        fill="#ffd9c0"
        stroke="#d98a72"
      />
      <rect x="553" y="160" width="5" height="15" fill="#ff8f73" />
      <rect x="559" y="163" width="5" height="12" fill="#2f7f86" />
      <Contact x={612} y={281} rx={26} />
      {[
        { x: 598, c: "#ff8f73", s: "#fff0da" },
        { x: 624, c: "#fff0da", s: "#2f8f93" },
      ].map(({ x, c, s }) => (
        <g key={x} transform={`rotate(${x < 610 ? -3 : 3} ${x} 281)`}>
          <path
            d={`M${x - 10} 278 C${x - 15} 230 ${x - 12} 168 ${x} 144 C${x + 12} 168 ${x + 15} 230 ${x + 10} 278 Q${x} 284 ${x - 10} 278 Z`}
            fill={c}
          />
          <path d={`M${x} 146 V281`} stroke={s} strokeWidth="4" />
          <path
            d={`M${x - 13} 222 Q${x} 228 ${x + 13} 222 V232 Q${x} 238 ${x - 13} 232 Z`}
            fill={s}
          />
          <path
            d={`M${x - 10} 278 C${x - 15} 230 ${x - 12} 168 ${x} 144 C${x + 12} 168 ${x + 15} 230 ${x + 10} 278 Q${x} 284 ${x - 10} 278 Z`}
            fill="url(#cloth)"
          />
        </g>
      ))}
    </Shell>
    <Shell x={730} top={117} wall="#f2dcc4">
      <SeaView x={912} y={134} w={176} h={121} floor={285} bars={1} />
      {/* The right-hand pane stands open: finds fly in here. */}
      <path
        d="M1003 134 L1032 142 V250 L1003 255 Z"
        fill="#dff1ee"
        opacity=".55"
        stroke={BRONZE}
        strokeWidth="3"
      />
      <path
        d="M900 128 h14 q5 60 -1 126 h-13 q5 -62 0 -126 Z M1086 128 h14 q-5 60 0 126 h-13 q-6 -62 -1 -126 Z"
        fill="#fffaf0"
        opacity=".88"
      />
      <path d="M888 127 H1112" stroke={GILT} strokeWidth="3" />
      <Contact x={798} y={281} rx={38} />
      {[
        { x: 768, y: 236, w: 60, h: 44 },
        { x: 777, y: 206, w: 44, h: 30 },
      ].map((b) => (
        <g key={b.y}>
          <rect x={b.x} y={b.y} width={b.w} height={b.h} rx="7" fill="#d2a06a" />
          <rect x={b.x} y={b.y} width={b.w} height={b.h} rx="7" fill="url(#rattan)" opacity=".5" />
          <rect x={b.x - 2} y={b.y - 2} width={b.w + 4} height="9" rx="4" fill="#b98350" />
          <rect x={b.x} y={b.y} width={b.w} height={b.h} rx="7" fill="url(#cloth)" />
        </g>
      ))}
    </Shell>
  </>
);

const Study = () => (
  <Shell
    x={250}
    top={297}
    wall="#3f8785"
    back={
      <g stroke="#2a6a6b" strokeOpacity=".5">
        {times(11, (i) => (
          <path key={i} d={`M250 ${309 + i * 12} H650`} />
        ))}
        <path
          d={times(11, (r) =>
            times(20, (i) => `M${250 + i * 20 + (r % 2) * 10} ${309 + r * 12} v12`).join(""),
          ).join("")}
        />
      </g>
    }
  >
    <rect x="285" y="320" width="176" height="90" fill={INK} opacity=".3" filter="url(#soft)" />
    <rect x="282" y="315" width="176" height="90" rx="2" fill={OAK} />
    <rect x="287" y="320" width="166" height="80" fill="#d8ae7f" />
    <g fill="#9c7148" opacity=".5">
      {times(70, (i) => (
        <circle
          key={i}
          cx={r1(289 + scatter(i, 3) * 162)}
          cy={r1(322 + scatter(i, 5) * 76)}
          r=".9"
        />
      ))}
    </g>
    <Contact x={342} y={461} rx={66} />
    <path
      d="M298 434 L292 460 M386 434 L392 460"
      stroke={TEAK}
      strokeWidth="5"
      strokeLinecap="round"
    />
    <rect x="282" y="426" width="120" height="8" rx="3" fill={OAK} />
    <rect x="282" y="426" width="120" height="3" rx="1.5" fill="#ffe2b8" opacity=".7" />
    <g stroke={GILT} strokeWidth="2.2" fill="none">
      <path d="M314 426 V406 M299 408 H329" />
      <path d="M306 426 H322" strokeWidth="3" />
    </g>
    <path d="M293 410 q6 8 12 0 Z M323 410 q6 8 12 0 Z" fill={GILT} />
    <rect x="350" y="419" width="30" height="7" rx="1" fill="#ff8f73" />
    <rect x="353" y="413" width="26" height="6" rx="1" fill={SHELL} />
    <Contact x={610} y={461} rx={32} />
    <rect x="578" y="336" width="62" height="124" rx="3" fill={OAK} />
    <rect x="578" y="336" width="62" height="124" rx="3" fill="url(#wood)" />
    {times(3, (shelf) => {
      const y = 341 + shelf * 39;
      return (
        <g key={shelf}>
          <rect x="583" y={y} width="52" height="34" fill="#7a4f33" />
          <rect x="583" y={y} width="52" height="9" fill="url(#ceiling)" />
          {times(5, (i) => {
            const h = 20 + ((i * 3 + shelf * 5) % 4) * 3;
            const bx = 585 + (shelf % 2) * 18 + i * 6.2;
            return (
              <rect
                key={i}
                x={bx}
                y={y + 34 - h}
                width="5.4"
                height={h}
                rx=".6"
                fill={["#ff8f73", "#fff0da", "#2f8f93", "#f2c266", "#b98aa8"][(i * 2 + shelf) % 5]}
              />
            );
          })}
          <path
            d={`M${shelf % 2 ? 588 : 620} ${y + 34} q-6 -12 2 -17 v-4 h5 v4 q8 5 2 17 Z`}
            fill={["#fff0da", "#e59a80", "#8fc0b4"][shelf]}
          />
        </g>
      );
    })}
  </Shell>
);

const Hall = () => (
  <Shell x={730} top={297} wall="#eda388">
    <Canvas x={776} y={322} w={48} h={60}>
      <rect width="40" height="50" fill="#fbe3c4" />
      <circle cx="26" cy="16" r="9" fill="#ff7f62" />
      <path d="M0 34 Q12 22 22 32 T40 28 V50 H0 Z" fill="#2f8f93" />
      <path d="M0 42 Q14 34 40 42 V50 H0 Z" fill="#f2c266" />
    </Canvas>
    <SeaView x={978} y={318} w={62} h={92} floor={465} arch />
    <Contact x={860} y={461} rx={26} />
    <path d="M838 410 L842 460 H878 L882 410 Z" fill="#d2a06a" />
    <path d="M838 410 L842 460 H878 L882 410 Z" fill="url(#rattan)" opacity=".5" />
    <path d="M838 410 L842 460 H878 L882 410 Z" fill="url(#cloth)" />
    <ellipse cx="860" cy="409" rx="26" ry="5" fill="#fff4e4" />
    <path d="M834 409 a26 5 0 0 0 52 0 v3 a26 5 0 0 1 -52 0 Z" fill="#d9c4ae" />
    <Contact x={1062} y={462} rx={64} />
    <path
      d="M1002 456 V424 Q1002 396 1034 396 H1092 Q1122 396 1122 424 V456 Q1122 460 1116 460 H1008 Q1002 460 1002 456 Z"
      fill="#fff4e6"
    />
    <path d="M1018 456 V432 Q1018 424 1028 424 H1096 Q1108 424 1108 432 V456 Z" fill="#f5e2cf" />
    <path d="M1018 440 H1108" stroke="#cfae98" strokeWidth="1.5" />
    <path
      d="M1002 456 V424 Q1002 396 1034 396 H1092 Q1122 396 1122 424 V456 Q1122 460 1116 460 H1008 Q1002 460 1002 456 Z"
      fill="url(#cloth)"
      opacity=".7"
    />
    <rect
      x="1030"
      y="410"
      width="25"
      height="24"
      rx="6"
      fill="#2f8f93"
      transform="rotate(-9 1042 422)"
    />
    <rect
      x="1074"
      y="410"
      width="25"
      height="24"
      rx="6"
      fill="#ff8f73"
      transform="rotate(8 1086 422)"
    />
  </Shell>
);

const Office = () => (
  <Shell
    x={250}
    top={477}
    wall="#dcc3d3"
    floor="terrazzo"
    back={
      <g fill="#c9a9c0" opacity=".55">
        {times(54, (i) => {
          const x = 262 + (i % 18) * 23;
          const y = 502 + Math.floor(i / 18) * 34;
          return <path key={i} d={`M${x} ${y} a11.5 11.5 0 0 1 23 0 h-5 a6.5 6.5 0 0 0 -13 0 Z`} />;
        })}
      </g>
    }
  >
    <Contact x={308} y={641} rx={44} />
    <rect x="270" y="560" width="76" height="80" rx="7" fill="#f4e5d4" />
    <rect x="277" y="567" width="62" height="66" rx="4" fill="#e6d0bc" />
    <rect x="270" y="560" width="76" height="80" rx="7" fill="url(#cloth)" />
    <circle cx="306" cy="600" r="14" fill={GILT} />
    <circle cx="306" cy="600" r="9" fill="none" stroke="#8a6228" strokeOpacity=".6" />
    <path d="M306 588 V612 M294 600 H318" stroke="#8a6228" strokeWidth="2.5" />
    <rect x="327" y="592" width="4" height="16" rx="2" fill={GILT} />
    <Contact x={406} y={641} rx={56} />
    <path d="M370 596 L366 640 H376 L379 596 Z M436 596 L446 640 H436 L430 596 Z" fill={TEAK} />
    <rect x="366" y="596" width="80" height="17" fill={OAK} />
    <rect x="366" y="596" width="80" height="17" fill="url(#wood)" />
    <circle cx="406" cy="605" r="2.2" fill={GILT} />
    <rect x="354" y="586" width="104" height="10" rx="3" fill="#fff4e4" />
    <rect x="354" y="586" width="104" height="10" rx="3" fill="url(#terrazzo)" opacity=".8" />
    <path d="M388 586 L392 566 H420 L424 586 Z" fill="#2f8f93" />
    <path d="M388 586 L392 566 H420 L424 586 Z" fill="url(#cloth)" />
    <rect x="394" y="553" width="24" height="14" rx="1" fill="#fffaf0" />
    <g fill="#fff4e4">
      {times(8, (i) => (
        <rect
          key={i}
          x={394 + (i % 4) * 6.4}
          y={571 + Math.floor(i / 4) * 6}
          width="4"
          height="3.4"
          rx="1"
        />
      ))}
    </g>
    <SeaView x={568} y={502} w={58} h={84} floor={645} />
    <Leafy x={634} y={641} size={0.85} pot="#ff9a7e" />
  </Shell>
);

const FrontHall = () => (
  <Shell x={730} top={477} wall="#a9c3a4" floor="terrazzo">
    <rect x="958" y="482" width="150" height="19" rx="9" fill={INK} opacity=".25" />
    <rect x="956" y="484" width="152" height="20" rx="10" fill={GILT} />
    <rect x="959" y="487" width="146" height="14" rx="7" fill="#2b2430" />
    <g stroke="#b98350" strokeWidth="2.6" strokeLinecap="round">
      {times(28, (i) => {
        const a = (i / 28) * Math.PI * 2;
        const far = i % 2 ? 38 : 33;
        return (
          <path
            key={i}
            d={`M${r1(880 + Math.cos(a) * 24)} ${r1(545 + Math.sin(a) * 24)} L${r1(880 + Math.cos(a) * far)} ${r1(545 + Math.sin(a) * far)}`}
          />
        );
      })}
    </g>
    <circle cx="880" cy="545" r="26" fill="#b98350" />
    <circle cx="880" cy="545" r="22" fill="url(#glass)" />
    <path
      d="M868 556 L890 528 M876 561 L897 535"
      stroke="#fff"
      strokeOpacity=".45"
      strokeWidth="3"
    />
    <rect x="772" y="532" width="50" height="6" rx="2" fill={OAK} />
    <path d="M782 538 v6 M797 538 v6 M812 538 v6" stroke={GILT} strokeWidth="3" />
    <path d="M776 544 h12 l2 48 h-16 Z" fill="#ff9a7e" />
    <path d="M775 556 h14 M775 568 h14 M774 580 h15" stroke="#fff4e4" strokeWidth="3" />
    <path d="M776 544 h12 l2 48 h-16 Z" fill="url(#cloth)" />
    <ellipse cx="808" cy="556" rx="14" ry="15" fill="#e8c88f" />
    <ellipse cx="808" cy="555" rx="7" ry="8" fill="#d2a865" />
    <Leafy x={792} y={641} size={0.62} />
    <ellipse cx="985" cy="634" rx="122" ry="9" fill="#e9d3b4" />
    <ellipse cx="985" cy="634" rx="112" ry="7" fill="none" stroke="#d9785f" strokeWidth="2" />
    <ellipse cx="985" cy="634" rx="98" ry="5" fill="none" stroke="#2f8f93" strokeWidth="1.5" />
  </Shell>
);

const Archive = () => (
  <g>
    <rect x="238" y="657" width="904" height="170" fill="#8b6450" />
    <rect x="250" y="665" width="880" height="150" fill="#c39a78" />
    <g stroke="#8f6a50" strokeOpacity=".45">
      {times(6, (r) => (
        <path
          key={r}
          d={`M250 ${690 + r * 22} H1130${times(22, (i) => `M${250 + i * 41 + (r % 2) * 20} ${690 + r * 22} v-22`).join("")}`}
        />
      ))}
    </g>
    <rect x="250" y="665" width="880" height="150" fill="url(#pool)" />
    <rect x="250" y="799" width="880" height="16" fill="#7c5742" />
    <rect x="266" y="676" width="372" height="121" rx="3" fill={TEAK} />
    {times(48, (i) => {
      const x = 270 + (i % 12) * 30.6;
      const y = 680 + Math.floor(i / 12) * 29;
      return (
        <g key={i}>
          <rect x={x} y={y} width="28" height="26" rx="1.5" fill={i % 5 === 2 ? "#c9966a" : OAK} />
          <rect x={x} y={y} width="28" height="2" fill="#ffe2b8" opacity=".55" />
          <rect x={x + 7} y={y + 6} width="14" height="7" fill={SHELL} />
          <circle cx={x + 14} cy={y + 19} r="2" fill={GILT} />
        </g>
      );
    })}
    <rect x="266" y="676" width="372" height="121" fill="url(#corners)" />
    <rect x="250" y="665" width="880" height="34" fill="url(#ceiling)" />
    <rect
      x="808"
      y="686"
      width="290"
      height="112"
      rx="5"
      fill={INK}
      opacity=".25"
      filter="url(#soft)"
    />
    <rect x="808" y="686" width="290" height="110" rx="5" fill={TEAK} />
    <rect x="814" y="692" width="278" height="98" rx="3" fill={OAK} />
    <rect x="814" y="692" width="278" height="98" rx="3" fill="url(#wood)" />
    <rect x="832" y="722" width="58" height="36" rx="5" fill={GILT} />
    <rect x="839" y="736" width="44" height="8" rx="4" fill={INK} />
    <rect x="908" y="710" width="164" height="62" rx="2" fill={SHELL} />
  </g>
);

export const Scenery = memo(function Scenery() {
  return (
    <g>
      <Landscape />
      <rect x="226" y="640" width="932" height="14" fill="url(#contact)" />
      <rect x="238" y="112" width="904" height="545" fill={SHELL} />
      <rect x="1130" y="112" width="12" height="388" fill="#dfc6b4" />
      <Lookout />
      <Study />
      <Hall />
      <Office />
      <FrontHall />
      <Archive />

      <rect x="650" y="117" width="80" height="698" fill="#5b4038" />
      <g stroke="#7a584a">
        {times(32, (i) => (
          <path key={i} d={`M650 ${132 + i * 22} H730`} />
        ))}
      </g>
      <rect x="650" y="117" width="80" height="698" fill="url(#wood)" />
      <path d="M660 117 V815 M720 117 V815" stroke={GILT} strokeWidth="2" opacity=".7" />
      {[285, 465, 645].map((y) => (
        <g key={y}>
          <path
            d={`M226 ${y} H650 V${y + 12} H226 Z M730 ${y} H1154 V${y + 12} H730 Z`}
            fill={SHELL}
          />
          <path
            d={`M226 ${y + 10.5} H650 M730 ${y + 10.5} H1154`}
            stroke="#b0887a"
            strokeWidth="3"
          />
        </g>
      ))}
      {/* The roof: a long flat slab over timber eaves. */}
      <path d="M206 112 H1174 L1150 121 H230 Z" fill="url(#soffit)" />
      <rect x="200" y="96" width="980" height="17" rx="1.5" fill={SHELL} />
      <rect x="200" y="109" width="980" height="4" fill="#d3b7a4" />
      <RoofTerrace />

      <rect x="745" y="146" width="14" height="570" fill="url(#brass)" />
      {[143, 323, 503].map((y) => (
        <g key={y}>
          <rect x="740" y={y - 9} width="24" height="18" rx="4" fill="url(#brass)" />
          <circle cx="752" cy={y} r="5.5" fill={INK} />
        </g>
      ))}
      <path d="M745 706 H759 L812 734 L804 748 L745 720 Z" fill="#c4934a" />

      <rect x="1128" y="500" width="16" height="145" fill="url(#pane)" />
      <path d="M1144 645 L1252 657 H1130 Z" fill="#ffe3a8" opacity=".5" />
      <path d="M1124 500 V490 H1172 V496 H1148 V500 Z" fill={SHELL} />
    </g>
  );
});
