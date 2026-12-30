import { type ReactNode, memo } from "react";

// Everything that never moves: sky, street, rooms, furniture. Drawn once.

const INK = "#1d1526";
const OAK = "#6b4228";
const WALNUT = "#4a2c1e";
const IVORY = "#efe3d2";
const GILT = "url(#gilt)";

export function Defs() {
  const stop = (offset: number, color: string, opacity = 1) => (
    <stop key={offset} offset={offset} stopColor={color} stopOpacity={opacity} />
  );
  return (
    <defs>
      <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
        {[stop(0, "#16283f"), stop(0.45, "#3b5672"), stop(0.8, "#b98a8b"), stop(1, "#eeb98f")]}
      </linearGradient>
      <linearGradient id="gilt" x1="0" y1="0" x2="0" y2="1">
        {[stop(0, "#f6dc9a"), stop(0.5, "#d9ab55"), stop(1, "#9c6f2c")]}
      </linearGradient>
      <linearGradient id="brass" x1="0" y1="0" x2="1" y2="0">
        {[stop(0, "#8a6228"), stop(0.35, "#f1d38c"), stop(0.6, "#c99a48"), stop(1, "#6f4c1e")]}
      </linearGradient>
      <linearGradient id="wood" x1="0" y1="0" x2="1" y2="0">
        {[
          stop(0, "#1a0f24", 0.28),
          stop(0.2, "#fff4de", 0.2),
          stop(0.42, "#fff4de", 0),
          stop(1, "#1a0f24", 0.5),
        ]}
      </linearGradient>
      <radialGradient id="wood-round" cx=".34" cy=".3" r=".78">
        {[stop(0, "#fff4de", 0.34), stop(0.45, "#fff4de", 0), stop(1, "#1a0f24", 0.46)]}
      </radialGradient>
      <linearGradient id="ceiling" x1="0" y1="0" x2="0" y2="1">
        {[stop(0, "#140d22", 0.5), stop(1, "#140d22", 0)]}
      </linearGradient>
      <linearGradient id="boards" x1="0" y1="0" x2="0" y2="1">
        {[stop(0, "#5a3622"), stop(1, "#a06a3f")]}
      </linearGradient>
      <linearGradient id="roof" x1="0" y1="0" x2="0" y2="1">
        {[stop(0, "#3b2c47"), stop(1, "#2a1f36")]}
      </linearGradient>
      <linearGradient id="plaster" x1="0" y1="0" x2="1" y2="0">
        {[stop(0, "#c98277"), stop(0.6, "#bd7369"), stop(1, "#9c5a56")]}
      </linearGradient>
      <linearGradient id="pane" x1="0" y1="0" x2="0" y2="1">
        {[stop(0, "#ffe7ad"), stop(1, "#f0ad5c")]}
      </linearGradient>
      <linearGradient id="earth" x1="0" y1="0" x2="0" y2="1">
        {[stop(0, "#2c1f33"), stop(1, "#1a1322")]}
      </linearGradient>
      <radialGradient id="pool" cx=".5" cy=".2" r=".75">
        {[stop(0, "#ffd894", 0.62), stop(0.5, "#ffc879", 0.2), stop(1, "#ffc879", 0)]}
      </radialGradient>
      <radialGradient id="corners" cx=".5" cy=".38" r=".74">
        {[stop(0.35, "#140d22", 0), stop(1, "#140d22", 0.58)]}
      </radialGradient>
      <radialGradient id="halo">{[stop(0, "#ffd48a", 0.55), stop(1, "#ffd48a", 0)]}</radialGradient>
    </defs>
  );
}

const times = <T,>(n: number, draw: (i: number) => T) =>
  Array.from({ length: n }, (_, i) => draw(i));
const Shadow = ({ x, y, rx }: { x: number; y: number; rx: number }) => (
  <ellipse cx={x} cy={y} rx={rx} ry="5" fill={INK} opacity=".34" />
);

function Townhouses() {
  const row: [x: number, width: number, top: number][] = [
    [-560, 110, 400],
    [-450, 130, 452],
    [-320, 96, 384],
    [-224, 84, 440],
    [-140, 80, 396],
    [-60, 120, 430],
    [60, 96, 470],
    [156, 90, 405],
    [1130, 80, 420],
    [1210, 118, 372],
    [1328, 92, 446],
    [1420, 130, 400],
    [1550, 90, 452],
    [1640, 110, 388],
    [1750, 120, 436],
    [1870, 130, 404],
  ];
  return (
    <g>
      {row.map(([x, width, top]) => (
        <g key={x} fill="#33445f">
          <path d={`M${x} 645 V${top} L${x + width / 2} ${top - 40} L${x + width} ${top} V645 Z`} />
          <rect x={x + width - 26} y={top - 46} width="13" height="40" />
          {times(6, (i) => (
            <rect
              key={i}
              x={x + width * (i % 2 ? 0.6 : 0.22)}
              y={top + 24 + Math.floor(i / 2) * 62}
              width="14"
              height="24"
              fill={(i * 7 + width) % 5 < 2 ? "#f2bd74" : "#27364e"}
              opacity=".85"
            />
          ))}
        </g>
      ))}
    </g>
  );
}

function Topiary({ x, size }: { x: number; size: number }) {
  return (
    <g transform={`translate(${x} 645) scale(${size})`}>
      <rect x="-4" y="-60" width="8" height="40" fill={WALNUT} />
      <circle cy="-40" r="22" fill="#2f5a48" />
      <circle cy="-82" r="29" fill="#2f5a48" />
      <circle cy="-82" r="29" fill="url(#wood-round)" />
      <circle cy="-40" r="22" fill="url(#wood-round)" />
      <path d="M-20 -22 H20 L15 0 H-15 Z" fill="#a4594f" />
      <path d="M-20 -22 H20 L15 0 H-15 Z" fill="url(#wood)" />
    </g>
  );
}

function Shell({
  x,
  top,
  floor,
  wall,
  dado,
  children,
}: { x: number; top: number; floor: number; wall: string; dado?: string; children?: ReactNode }) {
  const right = x + 400;
  const skirting = floor - 30;
  const middle = x + 200;
  return (
    <g>
      <rect x={x} y={top} width="400" height={floor - top} fill={wall} />
      {dado && (
        <>
          <rect x={x} y={skirting - 42} width="400" height="42" fill={dado} />
          <rect x={x} y={skirting - 45} width="400" height="4" fill={IVORY} opacity=".75" />
          {times(10, (i) => (
            <rect
              key={i}
              x={x + 8 + i * 39.5}
              y={skirting - 35}
              width="30"
              height="26"
              fill="none"
              stroke={INK}
              strokeOpacity=".22"
            />
          ))}
        </>
      )}
      <rect x={x} y={skirting} width="400" height="30" fill="url(#boards)" />
      <g stroke={INK} strokeOpacity=".28">
        {times(13, (i) => {
          const foot = x + (i * 400) / 12;
          return (
            <path key={i} d={`M${middle + (foot - middle) * 0.94} ${skirting} L${foot} ${floor}`} />
          );
        })}
      </g>
      <rect x={x} y={skirting - 5} width="400" height="5" fill={IVORY} opacity=".8" />
      <g fill={INK} opacity=".2">
        <path d={`M${x} ${top} L${x + 12} ${top + 10} V${skirting} L${x} ${floor} Z`} />
        <path d={`M${right} ${top} L${right - 12} ${top + 10} V${skirting} L${right} ${floor} Z`} />
      </g>
      {children}
      <rect x={x} y={top} width="400" height="6" fill={IVORY} />
      <rect x={x} y={top + 6} width="400" height="46" fill="url(#ceiling)" />
    </g>
  );
}

function Sash({ x, y, w, h }: { x: number; y: number; w: number; h: number }) {
  return (
    <g>
      <rect x={x - 6} y={y - 6} width={w + 12} height={h + 12} fill={IVORY} />
      <rect x={x} y={y} width={w} height={h} fill="#40587a" />
      <path d={`M${x} ${y + h} L${x + w} ${y + h * 0.3} V${y + h} Z`} fill="#c99792" opacity=".5" />
      <path
        d={`M${x + w / 2} ${y} V${y + h} M${x} ${y + h / 2} H${x + w}`}
        stroke={IVORY}
        strokeWidth="3"
      />
      <rect x={x - 10} y={y + h + 6} width={w + 20} height="5" fill={IVORY} />
    </g>
  );
}

function Picture({
  x,
  y,
  w,
  h,
  fill,
}: { x: number; y: number; w: number; h: number; fill: string }) {
  return (
    <g>
      <rect x={x + 2} y={y + 4} width={w} height={h} fill={INK} opacity=".3" />
      <rect x={x} y={y} width={w} height={h} fill={GILT} />
      <rect x={x + 4} y={y + 4} width={w - 8} height={h - 8} fill={IVORY} />
      <rect x={x + 9} y={y + 9} width={w - 18} height={h - 18} fill={fill} />
      <circle cx={x + w / 2} cy={y + h * 0.42} r={w * 0.13} fill={IVORY} opacity=".9" />
      <path
        d={`M${x + 9} ${y + h - 9} Q${x + w / 2} ${y + h * 0.5} ${x + w - 9} ${y + h - 9} Z`}
        fill={INK}
        opacity=".4"
      />
    </g>
  );
}

const Attic = () => (
  <g>
    <path d="M268 285 L334 112 H1046 L1112 285 Z" fill="#b98330" />
    <g stroke="#96671f" strokeOpacity=".6">
      {times(18, (i) => (
        <path key={i} d={`M${352 + i * 40} 112 V256`} />
      ))}
    </g>
    <path d="M268 285 L280 255 H1100 L1112 285 Z" fill="url(#boards)" />
    <g stroke={INK} strokeOpacity=".28">
      {times(24, (i) => (
        <path key={i} d={`M${690 + (i - 11.5) * 34} 255 L${690 + (i - 11.5) * 36.5} 285`} />
      ))}
    </g>
    <g stroke={WALNUT} strokeWidth="9">
      <path d="M334 116 H1046" />
      <path d="M470 112 L440 150 M900 112 L930 150" strokeWidth="6" />
    </g>
    <circle cx="372" cy="178" r="36" fill={IVORY} />
    <circle cx="372" cy="178" r="29" fill="#40587a" />
    <path d="M372 149 V207 M343 178 H401" stroke={IVORY} strokeWidth="3" />
    <Shadow x={352} y={280} rx={30} />
    <g stroke={WALNUT} strokeWidth="4" strokeLinecap="round" fill="none">
      <path d="M340 279 L352 236 L366 279 M352 236 L352 276" />
    </g>
    <g transform="rotate(-28 352 232)">
      <rect x="312" y="225" width="64" height="14" rx="3" fill="url(#gilt)" />
      <rect x="302" y="222" width="16" height="20" rx="2" fill={WALNUT} />
      <rect x="352" y="223" width="6" height="18" fill={WALNUT} />
    </g>
    <rect x="482" y="150" width="140" height="70" fill={WALNUT} />
    {times(12, (i) => {
      const x = 486 + (i % 6) * 22.6;
      const y = 154 + Math.floor(i / 6) * 32;
      const tall = 10 + ((i * 5) % 4) * 4;
      return (
        <g key={i}>
          <rect x={x} y={y} width="19" height="28" fill="#2c1a14" />
          <rect
            x={x + 3}
            y={y + 28 - tall}
            width="13"
            height={tall}
            fill={["#e8d9c0", "#b5564e", "#7f9fa8", "#d9ab55"][(i * 3) % 4]}
          />
        </g>
      );
    })}
    <Shadow x={798} y={281} rx={36} />
    <g>
      <rect x="768" y="232" width="58" height="48" fill="#8b5a35" />
      <rect x="778" y="204" width="42" height="28" fill="#74492b" />
      <path d="M797 232 V280 M799 204 V232" stroke="#c39460" strokeWidth="5" />
      <rect x="768" y="204" width="58" height="76" fill="url(#wood)" />
    </g>
    <Sash x={948} y={150} w={68} h={76} />
    <path d="M1016 150 L1042 140 V238 L1016 226 Z" fill="#bcd0dc" opacity=".45" />
    <path d="M1016 150 L1042 140 V238 L1016 226 Z" fill="none" stroke={IVORY} strokeWidth="4" />
    <path d="M334 112 H650 V154 H318 Z M730 112 H1046 L1062 154 H730 Z" fill="url(#ceiling)" />
  </g>
);

const Study = () => (
  <Shell x={250} top={297} floor={465} wall="#1f5558" dado="#184447">
    <rect x="286" y="320" width="176" height="90" fill={INK} opacity=".35" />
    <rect x="282" y="315" width="176" height="90" fill={GILT} />
    <rect x="287" y="320" width="166" height="80" fill="#8a6a48" />
    <Shadow x={342} y={460} rx={64} />
    <rect x="286" y="428" width="112" height="7" fill={OAK} />
    <path d="M294 435 V460 M390 435 V460" stroke={OAK} strokeWidth="7" />
    <rect x="286" y="428" width="112" height="12" fill="url(#wood)" />
    <g stroke={GILT} strokeWidth="2.5" fill="none">
      <path d="M314 428 V410 M299 411 H329" />
    </g>
    <path d="M293 413 q6 8 12 0 Z M323 413 q6 8 12 0 Z" fill={GILT} />
    <rect x="350" y="420" width="28" height="8" fill="#94434a" />
    <rect x="353" y="413" width="24" height="7" fill="#47688f" />
    <Shadow x={610} y={460} rx={30} />
    <rect x="582" y="348" width="56" height="112" fill={WALNUT} />
    {times(3, (shelf) => (
      <g key={shelf}>
        <rect x="586" y={352 + shelf * 35} width="48" height="31" fill="#24140f" />
        {times(7, (i) => {
          const h = 22 + ((i * 3 + shelf * 5) % 4) * 2;
          return (
            <rect
              key={i}
              x={587.5 + i * 6.6}
              y={383 + shelf * 35 - h}
              width="5.4"
              height={h}
              fill={["#94434a", "#d9ab55", "#7f9fa8", "#6b4a82", "#c9b391"][(i * 2 + shelf) % 5]}
            />
          );
        })}
      </g>
    ))}
  </Shell>
);

const Hall = () => (
  <Shell x={730} top={297} floor={465} wall="#a5525a" dado="#8b424b">
    <g stroke="#b8656b" strokeWidth="7" opacity=".45">
      {times(17, (i) => (
        <path key={i} d={`M${742 + i * 24} 303 V390`} />
      ))}
    </g>
    <Picture x={778} y={322} w={44} h={54} fill="#2f5a48" />
    <Picture x={1016} y={318} w={40} h={48} fill="#2c4f7c" />
    <Picture x={1066} y={326} w={36} h={38} fill="#b98330" />
    <Shadow x={860} y={461} rx={26} />
    <path d="M847 410 L843 460 M873 410 L877 460" stroke={WALNUT} strokeWidth="4" />
    <ellipse cx="860" cy="408" rx="24" ry="5" fill={OAK} />
    <Shadow x={1064} y={462} rx={58} />
    <path d="M1018 455 V414 Q1018 398 1034 398 H1094 Q1110 398 1110 414 V455 Z" fill="#54396a" />
    <rect x="1022" y="425" width="84" height="20" rx="5" fill="#6e4e87" />
    <rect x="1010" y="420" width="14" height="38" rx="6" fill="#483060" />
    <rect x="1104" y="420" width="14" height="38" rx="6" fill="#483060" />
    <rect x="1010" y="398" width="108" height="60" rx="8" fill="url(#wood)" opacity=".7" />
  </Shell>
);

const Counting = () => (
  <Shell x={250} top={477} floor={645} wall="#75668f">
    <g fill="#8a7ba6" opacity=".55">
      {times(48, (i) => {
        const x = 270 + (i % 12) * 33;
        const y = 494 + Math.floor(i / 12) * 32;
        return <path key={i} d={`M${x} ${y} l4 6 l-4 6 l-4 -6 Z`} />;
      })}
    </g>
    <Shadow x={308} y={641} rx={42} />
    <rect x="272" y="562" width="72" height="78" rx="3" fill="#3b3a4c" />
    <rect x="279" y="569" width="58" height="64" rx="2" fill="#565568" />
    <rect x="272" y="562" width="72" height="78" rx="3" fill="url(#wood)" opacity=".8" />
    <circle cx="306" cy="601" r="13" fill={GILT} />
    <path d="M306 591 V611 M296 601 H316" stroke={INK} strokeWidth="2.5" />
    <rect x="326" y="596" width="4" height="12" rx="2" fill={GILT} />
    <Shadow x={406} y={641} rx={52} />
    <rect x="364" y="596" width="84" height="44" fill={WALNUT} />
    <path d="M374 604 H402 V632 H374 Z M410 604 H438 V632 H410 Z" fill="none" stroke={OAK} />
    <rect x="358" y="589" width="96" height="8" fill={OAK} />
    <rect x="364" y="596" width="84" height="44" fill="url(#wood)" />
    <rect x="386" y="566" width="38" height="23" rx="2" fill={GILT} />
    <rect x="392" y="554" width="26" height="13" fill={IVORY} />
    <g fill={INK}>
      {times(6, (i) => (
        <circle key={i} cx={396 + (i % 3) * 9} cy={574 + Math.floor(i / 3) * 7} r="2" />
      ))}
    </g>
    <Sash x={572} y={506} w={50} h={68} />
  </Shell>
);

const Porch = () => (
  <Shell x={730} top={477} floor={645} wall="#4d7058" dado="#3f5f4a">
    <rect x="956" y="490" width="152" height="32" rx="3" fill={GILT} />
    <rect x="960" y="494" width="144" height="24" rx="2" fill={INK} />
    <circle cx="880" cy="540" r="31" fill={GILT} />
    <circle cx="880" cy="540" r="26" fill="#93a9b5" />
    <path
      d="M862 552 L892 518 M872 560 L900 528"
      stroke="#fff"
      strokeOpacity=".35"
      strokeWidth="4"
    />
    <Shadow x={792} y={641} rx={22} />
    <path
      d="M792 638 V522 M778 640 H806 M792 530 Q777 528 777 517 M792 530 Q807 528 807 517"
      stroke={WALNUT}
      strokeWidth="4.5"
      strokeLinecap="round"
      fill="none"
    />
    <path d="M777 521 q-12 38 2 60 q11 -20 3 -60 Z" fill="#94434a" />
    <ellipse cx="985" cy="634" rx="118" ry="8" fill="#7c2f3a" />
    <ellipse cx="985" cy="634" rx="106" ry="6" fill="none" stroke={GILT} strokeWidth="1.5" />
  </Shell>
);

const Archive = () => (
  <g>
    <rect x="238" y="657" width="904" height="170" fill="#3a2a40" />
    <rect x="250" y="665" width="880" height="150" fill="#1d2440" />
    <rect x="250" y="797" width="880" height="18" fill="#141a30" />
    {times(48, (i) => {
      const x = 270 + (i % 12) * 30.6;
      const y = 680 + Math.floor(i / 12) * 29;
      return (
        <g key={i}>
          <rect x={x} y={y} width="28" height="26" fill="#744a2c" />
          <rect x={x + 7} y={y + 6} width="14" height="7" fill={IVORY} opacity=".85" />
          <circle cx={x + 14} cy={y + 19} r="1.8" fill={GILT} />
        </g>
      );
    })}
    <rect x="270" y="680" width="364" height="113" fill="url(#corners)" />
    <rect x="250" y="665" width="880" height="40" fill="url(#ceiling)" />
    <rect x="808" y="686" width="290" height="110" fill="#4a2c1e" />
    <rect x="815" y="693" width="276" height="96" fill="#744a2c" />
    <rect x="815" y="693" width="276" height="96" fill="url(#wood)" opacity=".7" />
    <rect x="834" y="724" width="56" height="34" rx="3" fill="url(#gilt)" />
    <rect x="840" y="737" width="44" height="8" rx="2" fill={INK} />
    <rect x="908" y="710" width="164" height="62" fill="#f3e8d8" />
  </g>
);

export const Scenery = memo(function Scenery() {
  return (
    <g>
      <rect x="-1600" y="-700" width="4640" height="1345" fill="url(#sky)" />
      <g fill="#fff6e0">
        {times(26, (i) => (
          <circle
            key={i}
            cx={(i * 397) % 1440}
            cy={14 + ((i * 131) % 210)}
            r={i % 4 ? 1 : 1.7}
            opacity={0.35 + (i % 3) * 0.2}
          />
        ))}
      </g>
      <circle cx="1270" cy="118" r="90" fill="url(#halo)" opacity=".5" />
      <circle cx="1270" cy="118" r="34" fill="#f8ecd2" />
      <circle cx="1259" cy="110" r="6" fill="#e6d5b4" opacity=".7" />
      <circle cx="1281" cy="128" r="4" fill="#e6d5b4" opacity=".7" />
      <Townhouses />
      <rect x="-1600" y="645" width="4640" height="14" fill="#6c6673" />
      <rect x="-1600" y="645" width="4640" height="3" fill="#928a93" />
      <rect x="-1600" y="659" width="4640" height="500" fill="url(#earth)" />
      <Topiary x={86} size={1} />
      <Topiary x={186} size={1} />

      <path d="M206 300 L292 78 H1088 L1174 300 Z" fill="url(#roof)" />
      <rect x="1000" y="34" width="50" height="60" fill="#9c5a56" />
      <rect x="993" y="26" width="64" height="11" fill={IVORY} />
      <rect x="238" y="285" width="904" height="372" fill={IVORY} />
      <rect x="238" y="297" width="12" height="360" fill="#9c5a56" />
      <rect x="1130" y="297" width="12" height="360" fill="#9c5a56" />
      <Attic />
      <Study />
      <Hall />
      <Counting />
      <Porch />
      <Archive />

      <rect x="650" y="112" width="80" height="703" fill="#1a1322" />
      <path d="M660 112 V815 M720 112 V815" stroke={GILT} strokeWidth="1.5" opacity=".5" />
      {[285, 465, 645].map((y) => (
        <g key={y}>
          <rect x="238" y={y} width="412" height="12" fill={IVORY} />
          <rect x="730" y={y} width="412" height="12" fill={IVORY} />
          <path d={`M238 ${y + 11} H650 M730 ${y + 11} H1142`} stroke={INK} strokeOpacity=".3" />
        </g>
      ))}
      <rect x="745" y="140" width="14" height="576" fill="url(#brass)" />
      {[143, 323, 503].map((y) => (
        <g key={y}>
          <rect x="740" y={y - 9} width="24" height="18" rx="3" fill="url(#brass)" />
          <circle cx="752" cy={y} r="5.5" fill={INK} />
        </g>
      ))}
      <path d="M745 706 H759 L812 734 L804 748 L745 720 Z" fill="#b98a42" />

      <path d="M1128 645 V520 H1144 V645 Z" fill="url(#pane)" />
      <path d="M1144 645 L1250 658 H1130 Z" fill="#ffd894" opacity=".35" />
      <path d="M1124 520 V508 H1158 V514 H1148 V520 Z" fill={IVORY} />
      <circle cx="1206" cy="514" r="54" fill="url(#halo)" />
      <path d="M1206 645 V524 M1198 645 H1214" stroke={INK} strokeWidth="4" />
      <path
        d="M1198 524 L1194 502 H1218 L1214 524 Z"
        fill="url(#pane)"
        stroke={INK}
        strokeWidth="2"
      />
      <path d="M1192 502 L1206 492 L1220 502 Z" fill={INK} />
      <g>
        <Shadow x={1328} y={647} rx={80} />
        <rect x="1264" y="560" width="128" height="86" fill="#2c4f7c" />
        <rect x="1264" y="560" width="128" height="86" fill="url(#wood)" opacity=".7" />
        <rect
          x="1274"
          y="572"
          width="108"
          height="60"
          fill="none"
          stroke={GILT}
          strokeWidth="1.5"
        />
        <rect x="1268" y="490" width="120" height="64" fill="#241a2e" />
        <circle cx="1328" cy="520" r="62" fill="url(#halo)" />
        <path d="M1270 486 V556 M1386 486 V556" stroke={WALNUT} strokeWidth="5" />
        <rect x="1256" y="552" width="144" height="9" fill={IVORY} />
        {times(7, (i) => (
          <path
            key={i}
            d={`M${1248 + i * 23} 470 h23 v24 a11.5 10 0 0 1 -23 0 Z`}
            fill={i % 2 ? IVORY : "#a5434d"}
          />
        ))}
        <rect x="1248" y="463" width="161" height="9" fill="#7c2f3a" />
        <text
          x="1328"
          y="609"
          textAnchor="middle"
          fontSize="21"
          fill={IVORY}
          style={{ fontFamily: "var(--font-display)" }}
        >
          Test shop
        </text>
      </g>
    </g>
  );
});

function Window({ x, y }: { x: number; y: number }) {
  return (
    <g>
      {[x - 60, x + 38].map((sx) => (
        <g key={sx}>
          <rect x={sx} y={y} width="22" height="96" fill="#23493d" />
          <path
            d={times(9, (i) => `M${sx + 4} ${y + 12 + i * 9} h14`).join("")}
            stroke="#122a22"
            strokeWidth="2.5"
          />
        </g>
      ))}
      <path d={`M${x - 42} ${y - 8} H${x + 42} L${x + 36} ${y - 16} H${x - 36} Z`} fill={IVORY} />
      <rect x={x - 36} y={y - 6} width="72" height="106" fill={IVORY} />
      <rect x={x - 30} y={y} width="60" height="94" fill="url(#pane)" />
      <path
        d={`M${x - 30} ${y} q2 40 18 46 q-14 4 -18 0 Z M${x + 30} ${y} q-2 40 -18 46 q14 4 18 0 Z`}
        fill="#fff6e4"
        opacity=".8"
      />
      <path
        d={`M${x} ${y} V${y + 94} M${x - 30} ${y + 47} H${x + 30}`}
        stroke={IVORY}
        strokeWidth="3"
      />
      <rect x={x - 42} y={y + 98} width="84" height="7" fill={IVORY} />
      <rect x={x - 42} y={y + 105} width="84" height="4" fill={INK} opacity=".22" />
    </g>
  );
}

/** The front of the house. Drawn once, shown as two hinged halves. */
export const Facade = memo(function Facade() {
  return (
    <g>
      <path d="M206 300 L292 78 H1088 L1174 300 Z" fill="url(#roof)" />
      <g stroke="#564264" strokeOpacity=".55" fill="none">
        {times(11, (r) => {
          const y = 98 + r * 18;
          const spread = (86 * (y - 78)) / 222;
          const left = 292 - spread;
          const width = 796 + spread * 2;
          const slates = Math.floor(width / 26);
          return (
            <path
              key={r}
              d={`M${left} ${y} H${left + width}${times(slates, (i) => `M${left + (i + (r % 2 ? 0.5 : 1)) * 26} ${y} v18`).join("")}`}
            />
          );
        })}
      </g>
      <rect x="286" y="72" width="808" height="8" fill={GILT} />
      <rect x="238" y="297" width="904" height="360" fill="url(#plaster)" />
      {[238, 1118].map((x) => (
        <g key={x} fill={IVORY}>
          {times(15, (i) => (
            <rect
              key={i}
              x={i % 2 ? x : x + (x < 690 ? 0 : 4)}
              y={308 + i * 23}
              width={i % 2 ? 24 : 20}
              height="21"
            />
          ))}
        </g>
      ))}
      <rect x="222" y="288" width="936" height="9" fill={IVORY} />
      <rect x="230" y="297" width="920" height="7" fill="#cfbfac" />
      <g fill={IVORY}>
        {times(46, (i) => (
          <rect key={i} x={236 + i * 20} y="304" width="9" height="6" />
        ))}
      </g>
      <rect x="238" y="310" width="904" height="14" fill="url(#ceiling)" />
      <rect x="238" y="467" width="904" height="9" fill={IVORY} />
      <rect x="238" y="476" width="904" height="12" fill="url(#ceiling)" opacity=".7" />
      <rect x="238" y="641" width="904" height="16" fill="#5d4c62" />
      {[390, 690, 990].map((x) => (
        <g key={x}>
          <rect x={x - 42} y="176" width="84" height="88" fill="url(#plaster)" />
          <path d={`M${x - 58} 180 L${x} 132 L${x + 58} 180 Z`} fill={IVORY} />
          <path d={`M${x - 38} 174 L${x} 143 L${x + 38} 174 Z`} fill="#bd7369" />
          <rect x={x - 29} y="186" width="58" height="72" fill={IVORY} />
          <rect x={x - 23} y="192" width="46" height="60" fill="url(#pane)" />
          <path d={`M${x} 192 V252 M${x - 23} 222 H${x + 23}`} stroke={IVORY} strokeWidth="3" />
        </g>
      ))}
      {[340, 515, 865, 1040].map((x) => (
        <Window key={x} x={x} y={344} />
      ))}
      <Window x={340} y={522} />
      <Window x={1040} y={522} />
      <rect x="650" y="336" width="80" height="110" rx="40" fill={IVORY} />
      <rect x="657" y="343" width="66" height="96" rx="33" fill="url(#pane)" />
      <path d="M690 343 V439 M657 391 H723" stroke={IVORY} strokeWidth="3" />
      <circle cx="690" cy="560" r="130" fill="url(#halo)" />
      <path d="M592 508 L690 470 L788 508 Z" fill={IVORY} />
      <path d="M622 503 L690 477 L758 503 Z" fill="#cfbfac" />
      <rect x="592" y="508" width="196" height="12" fill={IVORY} />
      {[600, 766].map((x) => (
        <g key={x}>
          <rect x={x} y="520" width="14" height="124" fill={IVORY} />
          <rect x={x} y="520" width="14" height="124" fill="url(#wood)" opacity=".6" />
          <rect x={x - 4} y="520" width="22" height="6" fill={IVORY} />
          <rect x={x - 4} y="637" width="22" height="8" fill={IVORY} />
        </g>
      ))}
      <rect x="630" y="526" width="120" height="119" fill={IVORY} />
      <path d="M638 552 A52 24 0 0 1 742 552 Z" fill="url(#pane)" />
      <rect x="638" y="554" width="104" height="91" fill="#1c5a47" />
      <path
        d="M646 562 H682 V594 H646 Z M698 562 H734 V594 H698 Z M646 602 H682 V637 H646 Z M698 602 H734 V637 H698 Z"
        fill="none"
        stroke="#0c3024"
        strokeWidth="2.5"
      />
      <path d="M690 554 V645" stroke="#0c3024" strokeWidth="2.5" />
      <circle cx="684" cy="600" r="3.5" fill={GILT} />
      <circle cx="696" cy="600" r="3.5" fill={GILT} />
      <rect x="578" y="645" width="224" height="12" fill="#a496a2" />
    </g>
  );
});
