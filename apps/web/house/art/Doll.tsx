import type { ReactNode } from "react";
import type { DollName } from "../stage";

// Turned-wood dolls. The colour is flat paint; `wood` lays the same light and
// shade over every one, so they read as a set carved by one hand.

const INK = "#1d1526";
const GILT = "url(#gilt)";
const IVORY = "#f3e8d8";

const PAINT: Record<DollName, { coat: string; sleeve: string; skin: string; hair: string }> = {
  scout: { coat: "#c98a2e", sleeve: "#b27524", skin: "#e0ab82", hair: "#4a2a1a" },
  analyst: { coat: "#2c4f7c", sleeve: "#234166", skin: "#7c4d32", hair: "#1c141f" },
  treasurer: { coat: "#6b4a82", sleeve: "#5a3d70", skin: "#ecc6a4", hair: "#aaa5b3" },
  guardian: { coat: "#1c5a47", sleeve: "#164939", skin: "#643c28", hair: "#1c141f" },
  concierge: { coat: "#b23a48", sleeve: "#972f3c", skin: "#d0935f", hair: "#74281a" },
};

const BODY = "M-23 -2 C-27 -28 -18 -59 0 -59 C18 -59 27 -28 23 -2 Q0 5 -23 -2 Z";
const buttons = (xs: number[], ys: number[], r = 2.2) =>
  xs.flatMap((x) => ys.map((y) => <circle key={`${x}${y}`} cx={x} cy={y} r={r} fill={GILT} />));

const DRESS: Record<DollName, ReactNode> = {
  scout: (
    <>
      <path d="M-22.5 -19 Q0 -11 22.5 -19 L23.5 -11 Q0 -3 -23.5 -11 Z" fill={IVORY} />
      <path d="M-14 -52 L19 -15" stroke="#5f3a1e" strokeWidth="3.5" />
      <rect x="11" y="-21" width="13" height="11" rx="2.5" fill="#5f3a1e" />
      <rect x="15.5" y="-17" width="4" height="3" fill={GILT} />
    </>
  ),
  analyst: (
    <>
      <path d="M-8 -57 L0 -37 L8 -57 Z" fill={IVORY} />
      <path d="M0 -37 L0 -2" stroke={INK} strokeOpacity=".35" />
      {buttons([4], [-29, -19])}
      <path d="M-15 -28 V-20" stroke={GILT} strokeWidth="2" />
    </>
  ),
  treasurer: (
    <>
      <path d="M-9 -57 L0 -30 L9 -57 Z" fill={IVORY} />
      <path d="M-5 -54 L0 -50 L5 -54 V-46 L0 -50 L-5 -46 Z" fill={GILT} />
      <path d="M2 -25 Q9 -14 18 -21" stroke={GILT} strokeWidth="1.6" fill="none" />
      <circle cx="18" cy="-19" r="3.6" fill={GILT} />
    </>
  ),
  guardian: (
    <>
      {buttons([-6.5, 6.5], [-46, -36, -26])}
      <path d="M-24.5 -17 Q0 -10 24.5 -17 V-11.5 Q0 -4.5 -24.5 -11.5 Z" fill="#0c3024" />
      <rect x="-5" y="-15.5" width="10" height="8" rx="1.5" fill={GILT} />
      <path d="M-18 -50 L-8 -56 M18 -50 L8 -56" stroke={GILT} strokeWidth="4" />
    </>
  ),
  concierge: (
    <>
      <path d="M0 -56 V-4" stroke={GILT} strokeWidth="1.8" />
      {buttons([-7, 7], [-44, -33, -22], 1.9)}
      <path d="M-10 -55 Q0 -47 10 -55" stroke={IVORY} strokeWidth="4" fill="none" />
    </>
  ),
};

function Hair({ name, front }: { name: DollName; front: boolean }) {
  const fill = PAINT[name].hair;
  if (!front) {
    if (name === "analyst")
      return (
        <g fill={fill}>
          <circle cy="-99" r="8" />
          <circle cy="-77.5" r="19.5" />
        </g>
      );
    if (name === "concierge")
      return (
        <path
          d="M-20 -76 C-23 -99 23 -99 20 -76 C24 -66 22 -58 18 -57 H-18 C-22 -58 -24 -66 -20 -76 Z"
          fill={fill}
        />
      );
    return name === "scout" ? <circle cy="-78" r="19" fill={fill} /> : null;
  }
  const d = {
    scout: "M-17.2 -79 C-15 -94 15 -94 17.2 -79 C8 -86 -8 -86 -17.2 -79 Z",
    analyst: "M-17.2 -78 C-17 -97 17 -97 17.2 -78 C9 -88 -6 -90 -17.2 -78 Z",
    treasurer:
      "M-17 -73 C-21 -80 -18 -87 -14 -88 L-13 -76 Z M17 -73 C21 -80 18 -87 14 -88 L13 -76 Z",
    guardian: "",
    concierge:
      "M-17.2 -76 C-17 -96 17 -96 17.2 -76 C12 -84 4 -88 -4 -88 C-6 -82 -11 -78 -17.2 -76 Z",
  }[name];
  return d ? <path d={d} fill={fill} /> : null;
}

const HAT: Record<DollName, ReactNode> = {
  scout: (
    <>
      <ellipse cy="-88" rx="26" ry="5" fill="#74502d" />
      <path d="M-15.5 -89 C-15.5 -107 15.5 -107 15.5 -89 Q0 -84 -15.5 -89 Z" fill="#8f6438" />
      <path d="M-15.8 -91 Q0 -86 15.8 -91 V-95.5 Q0 -90.5 -15.8 -95.5 Z" fill={INK} />
    </>
  ),
  analyst: null,
  treasurer: (
    <path d="M-18 -84 Q0 -94 18 -84 L23 -80 Q0 -88 -23 -80 Z" fill="#1f7a5c" fillOpacity=".92" />
  ),
  guardian: (
    <>
      <path d="M-17 -89 L-18 -107 Q0 -114 18 -107 L17 -89 Z" fill="#1c5a47" />
      <path d="M-17.3 -94 H17.3 V-88.5 H-17.3 Z" fill={GILT} />
      <path d="M-19 -88 Q0 -81 19 -88 Q0 -77 -19 -88 Z" fill={INK} />
    </>
  ),
  concierge: (
    <>
      <path d="M-12 -91 L-11.5 -103 Q0 -107 11.5 -103 L12 -91 Q0 -87 -12 -91 Z" fill="#b23a48" />
      <path d="M-12 -93.5 Q0 -89.5 12 -93.5" stroke={GILT} strokeWidth="2.4" fill="none" />
    </>
  ),
};

function Face({ name }: { name: DollName }) {
  return (
    <>
      <g fill={INK}>
        <circle cx="-6.3" cy="-76.5" r="2.1" />
        <circle cx="6.3" cy="-76.5" r="2.1" />
      </g>
      {name === "guardian" ? (
        <path
          d="M0 -70.5 C-4 -74 -11 -73 -14 -67 C-9 -68.5 -4 -66 0 -68.5 C4 -66 9 -68.5 14 -67 C11 -73 4 -74 0 -70.5 Z"
          fill={INK}
        />
      ) : (
        <path d="M-3.5 -68.5 Q0 -66 3.5 -68.5" stroke={INK} strokeWidth="1.7" fill="none" />
      )}
      {name === "analyst" && (
        <g fill="none" stroke={GILT} strokeWidth="1.5">
          <circle cx="-6.8" cy="-76.5" r="5.6" />
          <circle cx="6.8" cy="-76.5" r="5.6" />
          <path d="M-1.2 -76.5 H1.2" />
        </g>
      )}
    </>
  );
}

function Arm({ name, side }: { name: DollName; side: -1 | 1 }) {
  const x = 16.5 * side;
  const { sleeve, skin } = PAINT[name];
  return (
    <g
      data-part={`${side < 0 ? "left" : "right"}_${name}`}
      transform={`rotate(${-12 * side} ${x} -47)`}
    >
      <path d={`M${x} -47 V-26`} stroke={sleeve} strokeWidth="8" />
      <circle cx={x} cy="-22" r="4.6" fill={skin} />
    </g>
  );
}

/** Stands on 0,0 and is about 110 tall. `data-part` marks what the loop moves. */
export function Doll({ name }: { name: DollName }) {
  const { coat, skin } = PAINT[name];
  return (
    <g strokeLinecap="round" strokeLinejoin="round">
      <Hair name={name} front={false} />
      <path d={BODY} fill={coat} />
      {DRESS[name]}
      <path d={BODY} fill="url(#wood)" />
      <circle cy="-75" r="17.2" fill={skin} />
      <Hair name={name} front />
      <circle cy="-75" r="17.2" fill="url(#wood-round)" />
      <g data-part={`face_${name}`}>
        <Face name={name} />
      </g>
      {HAT[name]}
      <Arm name={name} side={-1} />
      <Arm name={name} side={1} />
    </g>
  );
}

export function Portrait({ name }: { name: DollName }) {
  return (
    <svg aria-hidden="true" viewBox="-31 -116 62 62" className="block size-full rounded-full">
      <rect x="-31" y="-116" width="62" height="62" fill="#4a3a55" />
      <Doll name={name} />
    </svg>
  );
}
