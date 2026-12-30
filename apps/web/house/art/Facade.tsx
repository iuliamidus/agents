import { memo } from "react";
import { BRONZE, GILT, OAK, SHELL, TEAK, r1, scatter, times } from "./draw";

// The front of the house. Drawn once, shown as two hinged halves.

function Glass({ x, y, w, h, bars }: { x: number; y: number; w: number; h: number; bars: number }) {
  return (
    <g>
      <rect x={x - 5} y={y - 5} width={w + 10} height={h + 10} fill={BRONZE} />
      <rect x={x} y={y} width={w} height={h} fill="url(#glass)" />
      <rect x={x} y={y + h * 0.45} width={w} height={h * 0.55} fill="url(#pane)" opacity=".5" />
      <path
        d={`M${x} ${y} q9 ${h / 2} 2 ${h} h${w * 0.1} q6 ${-h / 2} 0 ${-h} Z M${x + w} ${y} q-9 ${h / 2} -2 ${h} h${-w * 0.1} q-6 ${-h / 2} 0 ${-h} Z`}
        fill="#fff8ea"
        opacity=".62"
      />
      <path
        d={`M${x + w * 0.42} ${y} L${x + w * 0.2} ${y + h} H${x + w * 0.36} L${x + w * 0.6} ${y} Z M${x + w * 0.7} ${y} L${x + w * 0.5} ${y + h} H${x + w * 0.55} L${x + w * 0.76} ${y} Z`}
        fill="#fff"
        opacity=".2"
      />
      <path
        d={times(bars, (i) => `M${r1(x + ((i + 1) * w) / (bars + 1))} ${y} V${y + h}`).join("")}
        stroke={BRONZE}
        strokeWidth="3.5"
      />
      <rect x={x} y={y} width={w} height="12" fill="url(#ceiling)" />
    </g>
  );
}

function Bougainvillea({
  x,
  y,
  spread,
  drop,
  n,
  salt,
}: Record<"x" | "y" | "spread" | "drop" | "n" | "salt", number>) {
  return (
    <g>
      {times(n, (i) => {
        const t = scatter(i, salt);
        const cx = x + (scatter(i, salt + 3) - 0.5) * spread * (1 - t * 0.55);
        const cy = y + t * drop;
        const r = 5 + scatter(i, salt + 5) * 6;
        const leaf = i % 4 === 0;
        return (
          <g
            key={i}
            transform={`translate(${r1(cx)} ${r1(cy)}) rotate(${Math.round(scatter(i, salt + 7) * 360)}) scale(${r1(r / 5)})`}
          >
            <path
              d={
                leaf
                  ? "M0 -6 Q5 0 0 6 Q-5 0 0 -6 Z"
                  : "M0 0 Q-6 -5 0 -6 Q6 -5 0 0 Q6 3 3 6 Q-2 5 0 0 Q-5 6 -6 1 Q-4 -2 0 0 Z"
              }
              fill={leaf ? "#3d7d5c" : ["#e8557f", "#f27a97", "#cf3f70"][i % 3]}
            />
          </g>
        );
      })}
    </g>
  );
}

export const Facade = memo(function Facade() {
  return (
    <g>
      <rect x="226" y="112" width="928" height="545" fill="url(#stucco)" />
      <g fill="#c9a894" opacity=".35">
        {times(180, (i) => (
          <circle
            key={i}
            cx={r1(230 + scatter(i, 2) * 920)}
            cy={r1(125 + scatter(i, 4) * 515)}
            r=".8"
          />
        ))}
      </g>

      <Glass x={262} y={136} w={330} h={136} bars={3} />
      <Glass x={788} y={136} w={330} h={136} bars={3} />
      <path d="M226 118 H1154 V136 H226 Z" fill="url(#ceiling)" />
      <path d="M206 112 H1174 L1154 121 H226 Z" fill="url(#soffit)" />
      <rect x="206" y="96" width="968" height="17" fill={SHELL} />
      <rect x="206" y="109" width="968" height="4" fill="#d3b7a4" />

      {/* Balcony */}
      <rect x="206" y="282" width="968" height="13" fill={SHELL} />
      <rect x="206" y="292" width="968" height="4" fill="#d3b7a4" />
      <rect x="226" y="296" width="928" height="26" fill="url(#ceiling)" />
      <path d="M216 240 H646 V282 H216 Z M734 240 H1164 V282 H734 Z" fill="#dff3f0" opacity=".32" />
      <path d="M212 240 H648 M732 240 H1168" stroke={GILT} strokeWidth="3.5" />
      <path
        d={times(5, (i) => `M${216 + i * 107.5} 240 v42 M${734 + i * 107.5} 240 v42`).join("")}
        stroke="#fffaf0"
        strokeWidth="2.5"
      />

      <Glass x={272} y={334} w={150} h={118} bars={1} />
      <Glass x={958} y={334} w={150} h={118} bars={1} />
      {[446, 810].map((x) => (
        <g key={x}>
          <rect x={x} y="312" width="124" height="152" fill={TEAK} />
          {times(12, (i) => (
            <g key={i}>
              <rect
                x={x + 1 + i * 10.4}
                y="312"
                width="8.4"
                height="152"
                fill={i % 3 ? OAK : "#ca9a6b"}
              />
              <rect
                x={x + 1 + i * 10.4}
                y="312"
                width="2"
                height="152"
                fill="#ffe2b8"
                opacity=".5"
              />
            </g>
          ))}
          <rect x={x} y="312" width="124" height="22" fill="url(#ceiling)" />
        </g>
      ))}

      {/* Breeze blocks over the door */}
      <rect x="622" y="122" width="136" height="338" fill="#6d5148" />
      {times(5 * 12, (i) => {
        const x = 624 + (i % 5) * 26.6;
        const y = 124 + Math.floor(i / 5) * 28;
        return (
          <g key={i} fill="none" stroke="#fff1df" strokeWidth="4">
            <rect x={x + 1} y={y + 1} width="24.6" height="26" />
            <circle cx={x + 13.3} cy={y + 14} r="8" />
          </g>
        );
      })}
      <rect x="622" y="122" width="136" height="338" fill="url(#wood)" />
      <path d="M622 282 H758 V296 H622 Z" fill={SHELL} />

      <rect x="206" y="462" width="968" height="12" fill={SHELL} />
      <rect x="206" y="471" width="968" height="4" fill="#d3b7a4" />
      <rect x="226" y="475" width="928" height="26" fill="url(#ceiling)" />

      <Glass x={272} y={514} w={236} h={118} bars={2} />
      <Glass x={872} y={514} w={236} h={118} bars={2} />

      {/* The door */}
      <circle cx="690" cy="560" r="150" fill="url(#halo)" />
      <path d="M614 645 V548 A76 62 0 0 1 766 548 V645 Z" fill="#fff8ec" />
      <path d="M626 645 V552 A64 52 0 0 1 754 552 V645 Z" fill="#1c6f72" />
      <path
        d="M632 645 V553 A58 47 0 0 1 688 507 V645 Z M748 645 V553 A58 47 0 0 0 692 507 V645 Z"
        fill="#2a9a98"
      />
      <path
        d="M642 634 V562 A46 38 0 0 1 678 522 V634 Z M738 634 V562 A46 38 0 0 0 702 522 V634 Z"
        fill="none"
        stroke="#15595c"
        strokeWidth="2"
      />
      <path d="M632 645 V553 A58 47 0 0 1 688 507 V645 Z" fill="url(#cloth)" opacity=".7" />
      <path d="M692 645 V507 A58 47 0 0 1 748 553 V645 Z" fill="url(#cloth)" opacity=".7" />
      <rect x="665" y="594" width="50" height="11" rx="3" fill={GILT} />
      <rect x="670" y="598" width="40" height="3.5" rx="1.7" fill="#4a3424" />
      <path d="M682 612 v16 M698 612 v16" stroke={GILT} strokeWidth="4" strokeLinecap="round" />
      {[594, 786].map((x) => (
        <g key={x}>
          <circle cx={x} cy="556" r="36" fill="url(#halo)" />
          <rect x={x - 5} y="542" width="10" height="26" rx="5" fill="#fff3cf" />
          <path d={`M${x - 7} 541 h14 M${x - 7} 569 h14`} stroke={GILT} strokeWidth="3" />
        </g>
      ))}

      <Bougainvillea x={1106} y={300} spread={92} drop={250} n={150} salt={11} />
      <Bougainvillea x={1052} y={288} spread={170} drop={44} n={80} salt={23} />
      <Bougainvillea x={250} y={474} spread={70} drop={110} n={60} salt={31} />

      {[552, 828].map((x) => (
        <g key={x}>
          <ellipse cx={x} cy="645" rx="26" ry="5" fill="url(#contact)" />
          {[-60, 60, -36, 36, -14, 14].map((turn, i) => (
            <path
              key={turn}
              d="M-3 0 Q-7 -26 0 -50 Q7 -26 3 0 Z"
              transform={`translate(${x} 612) rotate(${turn})`}
              fill={i % 2 ? "#4f8f6b" : "#397758"}
            />
          ))}
          <path d={`M${x - 18} 610 H${x + 18} L${x + 13} 645 H${x - 13} Z`} fill="#fff4e4" />
          <path d={`M${x - 18} 610 H${x + 18} L${x + 13} 645 H${x - 13} Z`} fill="url(#cloth)" />
        </g>
      ))}
      <rect x="590" y="645" width="200" height="6" fill="#fff4e4" />
      <rect x="206" y="651" width="968" height="6" fill="#d9bfa8" />
    </g>
  );
});
