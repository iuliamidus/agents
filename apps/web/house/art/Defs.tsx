import { memo } from "react";

const stop = (offset: number, color: string, opacity = 1) => (
  <stop key={offset} offset={offset} stopColor={color} stopOpacity={opacity} />
);
type Stops = Parameters<typeof stop>[];

const Down = ({ id, stops }: { id: string; stops: Stops }) => (
  <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
    {stops.map((s) => stop(...s))}
  </linearGradient>
);
const Across = ({ id, stops }: { id: string; stops: Stops }) => (
  <linearGradient id={id} x1="0" y1="0" x2="1" y2="0">
    {stops.map((s) => stop(...s))}
  </linearGradient>
);

/** Every colour ramp in the house. The sun is low on the left, so light comes from there. */
export const Defs = memo(function Defs() {
  return (
    <defs>
      <Down
        id="sky"
        stops={[
          [0, "#2f6f97"],
          [0.34, "#7fb3bf"],
          [0.62, "#f3d3a6"],
          [0.82, "#f7ab7c"],
          [1, "#ee8468"],
        ]}
      />
      <Down
        id="sea"
        stops={[
          [0, "#e79f7f"],
          [0.12, "#6fa3a6"],
          [0.5, "#2b8390"],
          [1, "#4fb0ac"],
        ]}
      />
      <Down
        id="sand"
        stops={[
          [0, "#d9b48c"],
          [0.3, "#efd2a8"],
          [1, "#e2bb8b"],
        ]}
      />
      <Down
        id="earth"
        stops={[
          [0, "#d3a679"],
          [0.4, "#b07f5b"],
          [1, "#6e4a3b"],
        ]}
      />
      <Down
        id="water"
        stops={[
          [0, "#8fe3dc"],
          [0.25, "#3fb9bb"],
          [1, "#16788a"],
        ]}
      />
      <Down
        id="gilt"
        stops={[
          [0, "#fbe6b0"],
          [0.5, "#dcae5c"],
          [1, "#a87732"],
        ]}
      />
      <Across
        id="brass"
        stops={[
          [0, "#94692c"],
          [0.35, "#fbe3a6"],
          [0.6, "#d0a04e"],
          [1, "#7a5523"],
        ]}
      />
      <Across
        id="wood"
        stops={[
          [0, "#fff4de", 0.28],
          [0.35, "#fff4de", 0],
          [1, "#2a1420", 0.36],
        ]}
      />
      <Across
        id="cloth"
        stops={[
          [0, "#2a1420", 0.16],
          [0.24, "#fff8ec", 0.3],
          [0.5, "#fff8ec", 0],
          [1, "#2a1420", 0.42],
        ]}
      />
      <radialGradient id="vinyl" cx=".34" cy=".3" r=".8">
        {stop(0, "#fff6ea", 0.42)}
        {stop(0.45, "#fff6ea", 0)}
        {stop(1, "#3a1420", 0.4)}
      </radialGradient>
      <Down
        id="boards"
        stops={[
          [0, "#a8794f"],
          [1, "#dcb384"],
        ]}
      />
      <Down
        id="stone"
        stops={[
          [0, "#cdbfae"],
          [1, "#f3e8d8"],
        ]}
      />
      <Down
        id="ceiling"
        stops={[
          [0, "#3a2430", 0.32],
          [1, "#3a2430", 0],
        ]}
      />
      <Across
        id="daylight"
        stops={[
          [0, "#fff0cf", 0.42],
          [0.5, "#ffe6bd", 0.08],
          [1, "#5a3040", 0.2],
        ]}
      />
      <Across
        id="stucco"
        stops={[
          [0, "#fff3e0"],
          [0.55, "#fbe9d6"],
          [1, "#e3cbbd"],
        ]}
      />
      <Down
        id="soffit"
        stops={[
          [0, "#8d5f3e"],
          [1, "#c89264"],
        ]}
      />
      <linearGradient id="glass" x1="0" y1="0" x2=".5" y2="1">
        {stop(0, "#5f93a5")}
        {stop(0.42, "#f0c49b")}
        {stop(0.5, "#fbe0b4")}
        {stop(0.52, "#d98f74")}
        {stop(1, "#6c5663")}
      </linearGradient>
      <Down
        id="pane"
        stops={[
          [0, "#ffedc0"],
          [1, "#f6bd77"],
        ]}
      />
      <linearGradient id="shaft" x1="0" y1="0" x2=".6" y2="1">
        {stop(0, "#fff2cc", 0.6)}
        {stop(1, "#fff2cc", 0)}
      </linearGradient>
      <radialGradient id="pool" cx=".5" cy=".1" r=".8">
        {stop(0, "#ffe2a6", 0.5)}
        {stop(0.5, "#ffd08a", 0.16)}
        {stop(1, "#ffd08a", 0)}
      </radialGradient>
      <radialGradient id="corners" cx=".45" cy=".42" r=".78">
        {stop(0.45, "#3a1c2c", 0)}
        {stop(1, "#3a1c2c", 0.36)}
      </radialGradient>
      <radialGradient id="halo">
        {stop(0, "#ffe0a0", 0.7)}
        {stop(1, "#ffd48a", 0)}
      </radialGradient>
      <radialGradient id="sunglow">
        {stop(0, "#fff3c9", 0.95)}
        {stop(0.25, "#ffd896", 0.55)}
        {stop(1, "#ffb27a", 0)}
      </radialGradient>
      <radialGradient id="contact">
        {stop(0, "#2a1420", 0.55)}
        {stop(0.6, "#2a1420", 0.22)}
        {stop(1, "#2a1420", 0)}
      </radialGradient>
      <pattern id="terrazzo" width="46" height="30" patternUnits="userSpaceOnUse">
        <path d="M4 5 l4 -2 l2 3 l-4 2 Z M30 21 l5 1 l-2 3 Z" fill="#d98a72" />
        <path d="M18 12 l3 2 l-3 2 Z M40 6 l3 1 l-1 3 l-3 -1 Z" fill="#4f9896" />
        <path d="M10 22 l4 0 l-1 3 Z M25 4 l3 1 l-2 2 Z" fill="#c69a4e" />
      </pattern>
      <pattern id="rattan" width="6" height="6" patternUnits="userSpaceOnUse">
        <path d="M0 0 L6 6 M6 0 L0 6" stroke="#7d5432" strokeWidth="1.1" />
      </pattern>
      <filter id="soft" x="-30%" y="-30%" width="160%" height="160%">
        <feGaussianBlur stdDeviation="3" />
      </filter>
      <filter id="haze" x="-30%" y="-60%" width="160%" height="220%">
        <feGaussianBlur stdDeviation="9" />
      </filter>
    </defs>
  );
});
