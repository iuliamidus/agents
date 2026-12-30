import { memo } from "react";
import { GILT, INK, OAK, SHELL, TEAK, r1, scatter, times } from "./draw";

// Everything outside the house: the sky, the Pacific, the beach, the pool, the shop.

function Frond({ angle, length, shade }: { angle: number; length: number; shade: string }) {
  // The rib leaves the crown at `angle`, then its own weight bends it down.
  const a = (angle * Math.PI) / 180;
  const at = (t: number) => ({
    x: Math.cos(a) * length * t,
    y: Math.sin(a) * length * t + length * 0.62 * t * t,
  });
  const leaves = times(26, (i) => {
    const t = 0.1 + (i / 26) * 0.9;
    const p = at(t);
    const q = at(Math.min(1, t + 0.05));
    const rib = Math.atan2(q.y - p.y || 0.1, q.x - p.x || 0.1);
    const size = length * 0.3 * Math.sin(Math.PI * (0.12 + t * 0.8));
    return [0.75, -0.75]
      .map((turn) => {
        const x = p.x + Math.cos(rib + turn) * size;
        const y = p.y + Math.sin(rib + turn) * size + size * 0.35;
        return `M${r1(p.x)} ${r1(p.y)} L${r1(x)} ${r1(y)}`;
      })
      .join("");
  }).join("");
  const mid = at(0.5);
  const tip = at(1);
  return (
    <g stroke={shade} fill="none" strokeLinecap="round">
      <path d={leaves} strokeWidth="2" />
      <path
        d={`M0 0 Q${r1(mid.x)} ${r1(mid.y - length * 0.16)} ${r1(tip.x)} ${r1(tip.y)}`}
        strokeWidth="2.4"
      />
    </g>
  );
}

function Palm({
  x,
  height,
  lean,
  size = 1,
}: Record<"x" | "height" | "lean", number> & { size?: number }) {
  const top = { x: x + lean, y: 648 - height };
  const trunk = (side: number, wide: number) =>
    `${r1(x + side * wide)} 648 Q${r1(x + lean * 0.15 + side * wide * 0.7)} ${r1(648 - height * 0.55)} ${r1(top.x + side * wide * 0.5)} ${top.y}`;
  const angles = [-172, -8, -150, -28, -128, -52, -105, -76, 172, 10, -90];
  return (
    <g>
      <path
        d={`M${trunk(-1, 7)} L${r1(top.x + 3.5)} ${top.y} Q${r1(x + lean * 0.15 + 5)} ${r1(648 - height * 0.55)} ${x + 7} 648 Z`}
        fill="#8a6549"
      />
      <path
        d={`M${trunk(-1, 6)}`}
        stroke="#ffd9a4"
        strokeOpacity=".55"
        strokeWidth="2.5"
        fill="none"
      />
      <g stroke="#5b3f2f" strokeOpacity=".5" strokeWidth="1.2">
        {times(Math.floor(height / 13), (i) => {
          const t = (i + 1) / (height / 13 + 1);
          const cx = x + 2 * (1 - t) * t * lean * 0.15 + t * t * lean;
          return <path key={i} d={`M${r1(cx - 5)} ${r1(648 - height * t)} q5 3 10 -1`} />;
        })}
      </g>
      <g transform={`translate(${top.x} ${top.y}) scale(${size})`}>
        {angles.map((a, i) => (
          <Frond
            key={a}
            angle={a}
            length={78 + scatter(i, 3) * 26}
            shade={["#1f4f45", "#2d6a55", "#3f7f5c", "#58935f"][i % 4]!}
          />
        ))}
        <circle cx="-4" cy="5" r="4.5" fill="#7a4e30" />
        <circle cx="5" cy="6" r="4.5" fill="#6a4128" />
      </g>
    </g>
  );
}

function Agave({ x, y, size = 1 }: { x: number; y: number; size?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${size})`}>
      {[-78, 78, -56, 56, -34, 34, -14, 14, 0].map((turn, i) => (
        <g key={turn} transform={`rotate(${turn})`}>
          <path d="M-4 0 Q-6 -20 0 -36 Q6 -20 4 0 Z" fill={i % 2 ? "#6fa08d" : "#4f8576"} />
          <path d="M-2 -2 Q-3 -20 0 -34" stroke="#d6ecd6" strokeOpacity=".6" fill="none" />
        </g>
      ))}
    </g>
  );
}

const Horizon = () => (
  <g>
    <rect x="-1600" y="-700" width="4640" height="705" fill="#2f6f97" />
    <rect x="-1600" y="0" width="4640" height="532" fill="url(#sky)" />
    <g filter="url(#haze)" fill="#ffe3c0">
      <ellipse cx="420" cy="150" rx="260" ry="9" opacity=".45" />
      <ellipse cx="1180" cy="92" rx="240" ry="10" opacity=".4" />
      <ellipse cx="90" cy="330" rx="240" ry="8" opacity=".6" />
      <ellipse cx="1330" cy="292" rx="280" ry="11" opacity=".55" />
      <ellipse cx="-420" cy="220" rx="300" ry="12" opacity=".45" />
      <ellipse cx="1900" cy="190" rx="320" ry="12" opacity=".45" />
    </g>
    <circle cx="112" cy="474" r="250" fill="url(#sunglow)" />
    <circle cx="112" cy="474" r="36" fill="#fff6d8" />
    {/* Bluffs along the coast, paler the further away they are. */}
    <path
      d="M1000 532 C1130 500 1220 470 1330 478 C1450 440 1600 430 1760 446 C2000 400 2400 420 3040 380 V532 Z"
      fill="#c98d86"
      opacity=".75"
    />
    <path
      d="M1120 540 C1230 520 1290 500 1400 506 C1500 470 1640 486 1800 470 C2100 440 2500 470 3040 440 V560 H1120 Z"
      fill="#8f6f78"
      opacity=".85"
    />
    <rect x="-1600" y="526" width="4640" height="82" fill="url(#sea)" />
    <g stroke="#fff3cf" strokeLinecap="round">
      {times(34, (i) => {
        const y = 529 + i * 2.1;
        const wide = 7 + i * 1.5 + scatter(i, 5) * 16;
        const x = 112 + (scatter(i, 2) - 0.5) * (14 + i * 2.4);
        return (
          <path
            key={i}
            d={`M${r1(x - wide)} ${r1(y)} H${r1(x + wide)}`}
            strokeWidth="1.3"
            opacity={r1(0.9 - i * 0.017)}
          />
        );
      })}
      {times(60, (i) => {
        const x = -900 + scatter(i, 7) * 3200;
        const y = 534 + scatter(i, 9) * 62;
        return (
          <path key={i} d={`M${r1(x)} ${r1(y)} h${r1(16 + scatter(i, 4) * 40)}`} opacity=".3" />
        );
      })}
    </g>
    <path
      d="M-1600 600 C-900 590 -500 612 -100 600 C200 592 700 606 1200 598 C1800 590 2400 608 3040 598 V660 H-1600 Z"
      fill="url(#sand)"
    />
    <path
      d="M-1600 600 C-900 590 -500 612 -100 600 C200 592 700 606 1200 598 C1800 590 2400 608 3040 598"
      stroke="#fffaf0"
      strokeWidth="4"
      opacity=".85"
      fill="none"
    />
    <g fill="none" stroke="#4d4a58" strokeWidth="1.8" strokeLinecap="round" opacity=".7">
      <path d="M330 214 q7 -7 12 0 q6 -7 13 -1" transform="translate(-140 60)" />
      <path d="M330 214 q5 -5 9 0 q5 -5 10 -1" transform="translate(-96 38)" />
      <path d="M330 214 q5 -5 9 0 q5 -5 10 -1" transform="translate(890 20)" />
    </g>
  </g>
);

/** The pool, cut open like the house. */
const Pool = () => (
  <g>
    <path d="M-60 655 H206 V742 Q206 760 188 760 H20 Q-60 752 -60 700 Z" fill="#fff2e0" />
    <path d="M-52 661 H198 V738 Q198 752 184 752 H24 Q-52 744 -52 698 Z" fill="url(#water)" />
    <g stroke="#eafffb" fill="none" strokeLinecap="round">
      {times(11, (i) => (
        <path
          key={i}
          d={`M${r1(-40 + scatter(i, 8) * 190)} ${r1(680 + scatter(i, 6) * 60)} q8 -5 16 0 t16 0`}
          opacity=".3"
          strokeWidth="1.6"
        />
      ))}
      <path d="M-52 662 H198" strokeWidth="2.5" opacity=".9" />
    </g>
    <path d="M-20 661 L40 750 H90 L30 661 Z" fill="#fff" opacity=".12" />
    <g stroke="#e8edf0" strokeWidth="3" fill="none">
      <path d="M176 700 V640 q0 -9 9 -9 q8 0 8 9 V648" />
      <path d="M164 700 V640 q0 -9 9 -9" opacity=".8" />
    </g>
    {/* Lounger and parasol */}
    <ellipse cx="86" cy="648" rx="66" ry="5" fill="url(#contact)" />
    <path d="M80 646 L92 500" stroke={SHELL} strokeWidth="4" />
    <path d="M22 528 Q40 480 96 484 Q150 494 160 540 Q92 512 22 528 Z" fill="#ff8f73" />
    <path d="M60 518 Q66 490 96 484 Q112 492 118 518 Q90 512 60 518 Z" fill={SHELL} />
    <path d="M22 528 Q40 480 96 484 Q150 494 160 540 Q92 512 22 528 Z" fill="url(#cloth)" />
    <path d="M34 646 L42 628 M128 646 L122 628" stroke={OAK} strokeWidth="4" />
    <path d="M28 628 H132" stroke={OAK} strokeWidth="5" strokeLinecap="round" />
    <path d="M36 622 H132 q5 0 5 4 H34 Z M36 624 L18 596 q3 -4 8 -1 L46 620 Z" fill={SHELL} />
    <path d="M60 622 h24 v5 h-24 Z" fill="#3d9c9a" />
  </g>
);

const Shop = () => (
  <g>
    <ellipse cx="1330" cy="648" rx="92" ry="7" fill="url(#contact)" />
    <path d="M1410 646 C1400 590 1404 500 1420 470 C1436 500 1440 590 1430 646 Z" fill="#fff0da" />
    <path d="M1415 646 C1409 590 1411 510 1420 474" stroke="#ff8f73" strokeWidth="6" fill="none" />
    <path
      d="M1410 646 C1400 590 1404 500 1420 470 C1436 500 1440 590 1430 646 Z"
      fill="url(#cloth)"
      opacity=".6"
    />
    <path d="M1268 470 V646 M1390 470 V646" stroke={TEAK} strokeWidth="7" />
    <rect x="1268" y="486" width="122" height="70" fill="#5a3a35" />
    <rect x="1268" y="486" width="122" height="70" fill="url(#pool)" />
    <path d="M1276 522 H1382" stroke={OAK} strokeWidth="4" />
    {["#3d9c9a", "#ff8f73", "#f2c266", "#fff0da", "#8fb7a0", "#d98a9a"].map((c, i) => (
      <rect
        key={c}
        x={1282 + i * 17}
        y={507 - (i % 3) * 3}
        width="10"
        height={13 + (i % 3) * 3}
        rx="2"
        fill={c}
      />
    ))}
    <rect x="1262" y="560" width="134" height="86" fill="#e9c79c" />
    <g stroke="#a87850" strokeOpacity=".55">
      {times(8, (i) => (
        <path key={i} d={`M1262 ${571 + i * 10.6} H1396`} />
      ))}
    </g>
    <rect x="1262" y="560" width="134" height="86" fill="url(#wood)" />
    <rect x="1276" y="580" width="106" height="42" rx="4" fill={SHELL} />
    <rect x="1254" y="552" width="150" height="10" rx="2" fill="#b27c50" />
    <rect x="1254" y="552" width="150" height="3" fill="#ffe2b8" opacity=".7" />
    {times(7, (i) => (
      <path
        key={i}
        d={`M${1250 + i * 23} 468 h23 l1 26 a11.5 9 0 0 1 -23 0 Z`}
        fill={i % 2 ? SHELL : "#ff8f73"}
      />
    ))}
    <path d="M1250 468 H1411 L1412 503 H1250 Z" fill="url(#ceiling)" opacity=".6" />
    <rect x="1246" y="460" width="169" height="9" rx="2" fill="#b27c50" />
    <text
      x="1329"
      y="608"
      textAnchor="middle"
      fontSize="20"
      fill={INK}
      style={{ fontFamily: "var(--font-display)" }}
    >
      Test shop
    </text>
  </g>
);

export const Landscape = memo(function Landscape() {
  return (
    <g>
      <Horizon />
      <Palm x={-150} height={350} lean={-50} size={1.15} />
      <Palm x={14} height={318} lean={34} size={0.98} />
      <Palm x={1480} height={330} lean={56} size={1.1} />
      <Palm x={1250} height={215} lean={-22} size={0.8} />
      <Palm x={1660} height={390} lean={-40} size={1.2} />
      <rect x="-1600" y="655" width="4640" height="520" fill="url(#earth)" />
      <g stroke="#fff0d4" strokeOpacity=".16" strokeWidth="5" fill="none">
        <path d="M-1600 700 C-600 686 -200 716 238 702 M1142 712 C1500 694 2000 726 3040 704" />
        <path d="M-1600 776 C-700 792 -200 768 238 784 M1142 780 C1500 794 2000 766 3040 786" />
      </g>
      <Pool />
      <rect x="-1600" y="645" width="4640" height="12" fill="#dcb58a" />
      <rect x="-1600" y="645" width="4640" height="3" fill="#ffe6bf" />
      <path
        d={times(190, (i) => `M${-1400 + i * 24} 648 v9`).join("")}
        stroke="#8a5a38"
        strokeOpacity=".45"
      />
      <Agave x={216} y={646} size={0.8} />
      <Agave x={1196} y={646} size={0.7} />
      <circle cx="1206" cy="628" r="46" fill="url(#halo)" />
      <rect x="1202" y="616" width="9" height="30" rx="2" fill="#4b3a33" />
      <rect x="1203" y="619" width="7" height="9" fill="#fff0c4" />
      <Shop />
      <circle cx="1206" cy="628" r="2" fill={GILT} />
    </g>
  );
});
