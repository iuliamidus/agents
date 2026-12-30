import type { ReactNode } from "react";
import type { DollName } from "../stage";
import { GILT, INK } from "./draw";

// Fashion dolls, about seven heads tall: moulded vinyl, set hair, jointed at the
// shoulder, elbow and hip. Each stands on 0,0. Flat colour goes down first, then
// `cloth` or `vinyl` lays the same light over all of them.

const IVORY = "#fff3e2";
const LINEN = "#ead6b6";

interface Look {
  skin: string;
  /** Lines on the skin: nose, lids, joints. */
  line: string;
  lip: string;
  iris: string;
  hair: string;
  gloss: string;
  sleeve: string;
  /** How much of the arm the sleeve covers. */
  cuff: "elbow" | "wrist";
  leg: string;
  hem: number;
  shoe: string;
}

const LOOK: Record<DollName, Look> = {
  scout: {
    skin: "#e8b48c",
    line: "#a5694a",
    lip: "#c9786a",
    iris: "#4b7f6a",
    hair: "#6b4327",
    gloss: "#c08a52",
    sleeve: "#e2a03c",
    cuff: "elbow",
    leg: LINEN,
    hem: -13,
    shoe: "#8a5a38",
  },
  analyst: {
    skin: "#8a5638",
    line: "#4d2a1c",
    lip: "#a9494f",
    iris: "#3a2016",
    hair: "#1f171c",
    gloss: "#6b5560",
    sleeve: "#2c5fa8",
    cuff: "wrist",
    leg: "#2c5fa8",
    hem: -5,
    shoe: "#f0c878",
  },
  treasurer: {
    skin: "#f3cdb0",
    line: "#b57a63",
    lip: "#c65a68",
    iris: "#5b83a6",
    hair: "#cfcbd4",
    gloss: "#ffffff",
    sleeve: "#a886c4",
    cuff: "wrist",
    leg: IVORY,
    hem: -5,
    shoe: "#a886c4",
  },
  guardian: {
    skin: "#6f432b",
    line: "#371d14",
    lip: "#8a4a42",
    iris: "#2a1710",
    hair: "#1c1418",
    gloss: "#5b4a50",
    sleeve: "#1f7a5e",
    cuff: "wrist",
    leg: IVORY,
    hem: -5,
    shoe: "#5a3626",
  },
  concierge: {
    skin: "#dba277",
    line: "#98583c",
    lip: "#d2414d",
    iris: "#5a7a3e",
    hair: "#9a3d22",
    gloss: "#f0965a",
    sleeve: "#f0604f",
    cuff: "elbow",
    leg: "#dba277",
    hem: -5,
    shoe: "#fff3e2",
  },
};

function torso(shoulder: number, waist: number, hip: number, bottom: number): string {
  const [s, w, h] = [shoulder, waist, hip];
  return `M${-s} -102 Q${-s + 1} -107.5 -5 -109.5 H5 Q${s - 1} -107.5 ${s} -102 C${s - 1.5} -95 ${w} -90 ${w} -83 C${w} -77 ${h} -73 ${h} ${bottom} Q0 ${bottom + 3} ${-h} ${bottom} C${-h} -73 ${-w} -77 ${-w} -83 C${-w} -90 ${-s + 1.5} -95 ${-s} -102 Z`;
}

const Lit = ({ d, fill, by = "cloth" }: { d: string; fill: string; by?: "cloth" | "vinyl" }) => (
  <>
    <path d={d} fill={fill} />
    <path d={d} fill={`url(#${by})`} />
  </>
);

function Leg({ name, side }: { name: DollName; side: -1 | 1 }) {
  const { skin, line, leg, hem, shoe } = LOOK[name];
  const x = (n: number) => n * side;
  const wide = name === "analyst" || name === "treasurer";
  const slim = name === "concierge";
  const [out, inn] = wide ? [11.5, 1.6] : slim ? [7, 2.4] : [9, 2.4];
  return (
    <g data-part={`${side < 0 ? "leftleg" : "rightleg"}_${name}`}>
      <Lit
        by="vinyl"
        fill={skin}
        d={`M${x(3)} -38 L${x(8)} -38 C${x(8.6)} -28 ${x(7.2)} -16 ${x(6.8)} -4 H${x(3.4)} C${x(3.4)} -16 ${x(2.4)} -28 ${x(3)} -38 Z`}
      />
      <path
        d={`M${x(2.8)} -4.5 Q${x(5)} -7 ${x(7)} -4.5 L${x(8.8)} -1.2 Q${x(8.8)} .4 ${x(7)} .4 H${x(2.6)} Q${x(1.8)} -2 ${x(2.8)} -4.5 Z`}
        fill={shoe}
      />
      {slim ? (
        <path
          d={`M${x(3.4)} -34 Q${x(5.6)} -32.4 ${x(7.8)} -34`}
          stroke={line}
          strokeOpacity=".5"
          strokeWidth=".7"
          fill="none"
        />
      ) : (
        <Lit
          fill={leg}
          d={`M${x(-0.6)} -70 H${x(10.5)} C${x(11)} -50 ${x(out)} -26 ${x(out)} ${hem} Q${x((out + inn) / 2)} ${hem + 1.6} ${x(inn)} ${hem} C${x(inn - 0.4)} -30 ${x(1)} -50 ${x(-0.6)} -70 Z`}
        />
      )}
      {!slim && (
        <path
          d={`M${x(6)} -64 C${x(6.6)} -44 ${x(6.6)} -24 ${x(6.4)} ${hem - 2}`}
          stroke={INK}
          strokeOpacity=".16"
          strokeWidth=".8"
          fill="none"
        />
      )}
    </g>
  );
}

const BLAZER = torso(13, 9, 11.5, -58);
const brass = (points: [number, number][], r = 1.1) =>
  points.map(([x, y]) => <circle key={`${x},${y}`} cx={x} cy={y} r={r} fill={GILT} />);

const DRESS: Record<DollName, ReactNode> = {
  scout: (
    <>
      <Lit d={torso(11.5, 8.6, 10, -65)} fill={IVORY} />
      <rect x="-10" y="-70.5" width="20" height="3.6" rx="1" fill="#8a5a38" />
      <rect x="-2" y="-71" width="4" height="4.6" rx=".8" fill={GILT} />
      <path d="M-4.8 -110 Q0 -103.4 4.8 -110 Z" fill={LOOK.scout.skin} />
      <path d="M-4.8 -109.4 Q0 -102.9 4.8 -109.4" stroke="#d9c4a8" strokeWidth=".8" fill="none" />
      {/* An open shirt */}
      <Lit
        d="M-12.8 -102 Q-12 -107.5 -5 -109.5 C-5 -96 -6.4 -80 -5.4 -62 L-11.4 -61 C-11.6 -76 -9.6 -90 -12.8 -102 Z"
        fill="#e2a03c"
      />
      <Lit
        d="M12.8 -102 Q12 -107.5 5 -109.5 C5 -96 6.4 -80 5.4 -62 L11.4 -61 C11.6 -76 9.6 -90 12.8 -102 Z"
        fill="#e2a03c"
      />
      <path d="M-5 -109.5 L-7.4 -101 L-3.4 -103 Z M5 -109.5 L7.4 -101 L3.4 -103 Z" fill="#f2bc62" />
      <path d="M-8 -107 Q0 -84 8.6 -80" stroke="#6b4327" strokeWidth="1.5" fill="none" />
      <rect x="5.5" y="-84" width="9" height="7.6" rx="1.8" fill="#6b4327" />
      <circle cx="10" cy="-80" r="1.3" fill={GILT} />
    </>
  ),
  analyst: (
    <>
      <Lit d={BLAZER} fill="#2c5fa8" />
      <path d="M-4.6 -109.5 L0 -84 L4.6 -109.5 Z" fill={IVORY} />
      <path
        d="M-4.6 -109.5 L-7.6 -98 L0 -83 L-3 -96 Z M4.6 -109.5 L7.6 -98 L0 -83 L3 -96 Z"
        fill="#3f78c6"
      />
      <path d="M0 -83 V-58" stroke={INK} strokeOpacity=".4" strokeWidth=".8" />
      {brass([
        [1.8, -79],
        [1.8, -72],
      ])}
      <path d="M-9 -68 H-4 M4.6 -68 H9.4" stroke={INK} strokeOpacity=".4" strokeWidth="1" />
      <path d="M-4.6 -110 L0 -99.6 L4.6 -110 Z" fill={LOOK.analyst.skin} />
      <path d="M-3.4 -108 Q0 -101.4 3.4 -108" stroke={GILT} strokeWidth=".7" fill="none" />
    </>
  ),
  treasurer: (
    <>
      <Lit d={torso(11.8, 8, 10, -68)} fill="#a886c4" />
      <path
        d="M-7 -100 Q-5 -88 -6 -76 M7 -99 Q5 -88 6 -76 M0 -98 V-74"
        stroke="#5f4180"
        strokeOpacity=".35"
        strokeWidth=".8"
        fill="none"
      />
      {/* A pussy-bow collar and high waistband */}
      <path
        d="M0 -108.4 C-8.6 -114 -9.6 -103 0 -106.4 C9.6 -103 8.6 -114 0 -108.4 Z"
        fill="#c3a6da"
      />
      <path d="M-1 -104 L-4.4 -89 L-.6 -91 Z M1 -104 L4.8 -88 L.8 -90 Z" fill="#b797d0" />
      <Lit d="M-8.4 -79 H8.4 L10.4 -66 H-10.4 Z" fill={IVORY} />
      <path d="M-8.4 -78.6 H8.4" stroke="#c9a87c" strokeWidth="1.6" />
    </>
  ),
  guardian: (
    <>
      <Lit d={torso(15.4, 11, 12.4, -58)} fill="#1f7a5e" />
      <path d="M-5 -109.5 L0 -92 L5 -109.5 Z" fill={IVORY} />
      <path d="M-1.3 -106 H1.3 L2 -95 L0 -92 L-2 -95 Z" fill="#c8504a" />
      <path
        d="M-5 -109.5 L-8.6 -97 L-1 -87 L-3.4 -98 Z M5 -109.5 L8.6 -97 L1 -87 L3.4 -98 Z"
        fill="#2f9674"
      />
      <path
        d="M3.4 -87 C4 -76 4 -68 3.6 -57"
        stroke={INK}
        strokeOpacity=".45"
        strokeWidth=".8"
        fill="none"
      />
      {brass(
        [
          [-3.4, -82],
          [3, -82],
          [-3.4, -74],
          [3, -74],
          [-3.4, -66],
          [3, -66],
        ],
        1.2,
      )}
      <path
        d="M-15 -103 L-8 -107.4 M15 -103 L8 -107.4"
        stroke={GILT}
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <path d="M8 -93 h4.6 v2 h-4.6 Z" fill={IVORY} />
    </>
  ),
  concierge: (
    <>
      <Lit
        d="M-11.4 -102 Q-10.4 -107 -5.4 -108.6 Q0 -101 5.4 -108.6 Q10.4 -107 11.4 -102 C10 -94 7.4 -90 7.4 -83 C8.6 -74 13.5 -56 15.5 -34 Q0 -29 -15.5 -34 C-13.5 -56 -8.6 -74 -7.4 -83 C-7.4 -90 -10 -94 -11.4 -102 Z"
        fill="#f0604f"
      />
      <path
        d="M-4 -78 C-6 -62 -8 -48 -8.4 -34 M4 -78 C6 -62 8 -48 8.4 -34 M0 -76 V-32"
        stroke="#8f2430"
        strokeOpacity=".4"
        strokeWidth=".9"
        fill="none"
      />
      <path d="M-7.7 -84.6 Q0 -82 7.7 -84.6 V-80 Q0 -77.4 -7.7 -80 Z" fill={IVORY} />
      <rect x="-1.8" y="-84" width="3.6" height="5" rx=".9" fill={GILT} />
      <path
        d="M-5 -108.4 Q0 -103 5 -108.4 L6.4 -105 L1.6 -101.4 L5 -93 L1 -95 L-.6 -101.4 L-6.4 -105 Z"
        fill="#2f9a98"
      />
      {brass([[-8, -99]], 1.5)}
    </>
  ),
};

function Hair({ name, front }: { name: DollName; front: boolean }) {
  const { hair, gloss } = LOOK[name];
  const shine = (d: string, w = 1.1) => (
    <path
      d={d}
      stroke={gloss}
      strokeOpacity=".36"
      strokeWidth={w}
      strokeLinecap="round"
      fill="none"
    />
  );
  if (!front) {
    switch (name) {
      case "analyst":
        return (
          <>
            <ellipse cy="-141" rx="6.8" ry="5.6" fill={hair} />
            {shine("M-4 -143.4 Q-1 -146 3 -144.6")}
            <ellipse cy="-128" rx="10.4" ry="10.6" fill={hair} />
          </>
        );
      case "treasurer":
        return (
          <path
            d="M-11 -128 C-12 -142 12 -142 11 -128 C12.4 -120 12.4 -114 10.4 -111 Q0 -108.6 -10.4 -111 C-12.4 -114 -12.4 -120 -11 -128 Z"
            fill={hair}
          />
        );
      case "concierge":
        return (
          <>
            <path
              d="M-10.6 -128 C-12 -143 12 -143 10.6 -128 C14 -119 11 -113 15 -104 C17 -97 14 -91 9 -90 C11 -97 5 -101 0 -101 C-5 -101 -11 -97 -9 -90 C-14 -91 -17 -97 -15 -104 C-11 -113 -14 -119 -10.6 -128 Z"
              fill={hair}
            />
            {shine("M-12.4 -120 C-14 -112 -10.6 -106 -13.6 -97")}
            {shine("M12.6 -118 C13.6 -110 11 -105 13.4 -98")}
          </>
        );
      default:
        return <ellipse cy="-127" rx="10" ry="9.6" fill={hair} />;
    }
  }
  switch (name) {
    case "analyst":
      return (
        <>
          <path
            d="M-9.4 -124 C-10.6 -139 10.6 -139 9.4 -124 C8 -131 4 -134 0 -134.4 C-4 -134 -8 -131 -9.4 -124 Z"
            fill={hair}
          />
          {shine("M-6 -133 Q-3 -136 1 -136.2")}
        </>
      );
    case "treasurer":
      return (
        <>
          <path
            d="M-9.6 -121 C-11.4 -139 9 -141 10 -127 C10.8 -122 10.8 -117 9.6 -113.4 C7.8 -118 8.8 -124 6 -128.4 C1 -127.6 -5 -129.6 -7 -132 C-7.4 -127 -8 -118 -9.4 -113.4 C-11 -116 -10.6 -119 -9.6 -121 Z"
            fill={hair}
          />
          {shine("M-6 -134.4 Q0 -138 6 -134", 1.3)}
          {shine("M9 -126 Q9.8 -120 9 -116")}
        </>
      );
    case "concierge":
      return (
        <>
          <path
            d="M-9.6 -121 C-11.6 -138 10.8 -140 9.8 -121 C8.6 -126 7 -130 2.4 -133 C-1 -128.4 -6 -127 -9.6 -121 Z"
            fill={hair}
          />
          {shine("M-7.6 -128 Q-5 -132.6 0 -133.6")}
        </>
      );
    case "scout":
      return (
        <path
          d="M-9.6 -121 C-10.8 -131 -8 -133 0 -133 C8 -133 10.8 -131 9.6 -121 C8.6 -124 8.4 -127 7.4 -129 H-7.4 C-8.4 -127 -8.6 -124 -9.6 -121 Z"
          fill={hair}
        />
      );
    default:
      return (
        <path
          d="M-9.4 -122 L-9.6 -130 H-7.6 Q-8 -125 -8.4 -121 Z M9.4 -122 L9.6 -130 H7.6 Q8 -125 8.4 -121 Z"
          fill={hair}
        />
      );
  }
}

const HAT: Partial<Record<DollName, ReactNode>> = {
  scout: (
    <>
      <path
        d="M-18 -130.4 Q0 -136 18 -130.4 Q13 -127 0 -127.2 Q-13 -127 -18 -130.4 Z"
        fill="#e6c384"
      />
      <path
        d="M-18 -130.4 Q0 -126.4 18 -130.4 Q13 -127 0 -127.2 Q-13 -127 -18 -130.4 Z"
        fill="#a87a40"
      />
      <Lit
        d="M-9.4 -131.4 C-10 -142 -5 -143.6 0 -142 C5 -143.6 10 -142 9.4 -131.4 Q0 -129.4 -9.4 -131.4 Z"
        fill="#ecd096"
      />
      <path d="M-9.6 -134.6 Q0 -132.6 9.6 -134.6 V-131.6 Q0 -129.4 -9.6 -131.6 Z" fill="#2f8f93" />
    </>
  ),
  guardian: (
    <>
      <Lit d="M-9.8 -131 L-12.4 -138.4 Q0 -144 12.4 -138.4 L9.8 -131 Z" fill="#1f7a5e" />
      <path d="M-10 -133.6 H10 V-130 H-10 Z" fill={GILT} />
      <path d="M-10.4 -130.4 Q0 -127.4 10.4 -130.4 Q0 -124 -10.4 -130.4 Z" fill="#17252a" />
      <circle cy="-136.6" r="1.9" fill={GILT} />
    </>
  ),
  concierge: (
    <g transform="rotate(-8 0 -136)">
      <Lit
        d="M-6.6 -134.4 L-6.2 -140.6 Q0 -142.6 6.2 -140.6 L6.6 -134.4 Q0 -132.4 -6.6 -134.4 Z"
        fill="#f0604f"
      />
      <path d="M-6.6 -135.6 Q0 -133.6 6.6 -135.6" stroke={GILT} strokeWidth="1.3" fill="none" />
    </g>
  ),
};

const HEAD =
  "M-9 -126 C-9.6 -137.4 9.6 -137.4 9 -126 C8.8 -119 5.4 -113 0 -112 C-5.4 -113 -8.8 -119 -9 -126 Z";
const SQUARE_JAW =
  "M-9.2 -126 C-9.6 -137.4 9.6 -137.4 9.2 -126 C9.2 -119 7.4 -113.4 3 -112 H-3 C-7.4 -113.4 -9.2 -119 -9.2 -126 Z";

function Eye({ name, side }: { name: DollName; side: -1 | 1 }) {
  const { iris, line, hair } = LOOK[name];
  const lashes = name !== "scout" && name !== "guardian";
  return (
    <g transform={`translate(${3.9 * side} -123.6) scale(${side} 1)`}>
      <path d="M-2.3 .2 Q-.4 -2.2 2.5 -.5 Q.6 1.8 -2.3 .2 Z" fill="#fffaf4" />
      <circle cx=".1" cy="-.2" r="1.3" fill={iris} />
      <circle cx=".1" cy="-.2" r=".65" fill="#140d10" />
      <circle cx={-0.4 * side} cy="-.8" r=".4" fill="#fff" />
      <path
        d="M-2.4 .1 Q-.4 -2.5 2.7 -.6"
        stroke="#21151a"
        strokeWidth={lashes ? 0.8 : 0.6}
        fill="none"
      />
      {lashes && <path d="M2.2 -1 L3.7 -1.9" stroke="#21151a" strokeWidth=".55" />}
      <path
        d="M-1.8 -2.8 Q.4 -3.9 2.5 -2.5"
        stroke={line}
        strokeOpacity=".45"
        strokeWidth=".5"
        fill="none"
      />
      <path
        d={lashes ? "M-2.2 -5 Q.6 -6.3 3.5 -4" : "M-2.4 -4.7 Q.4 -5.8 3.5 -3.9"}
        stroke={name === "treasurer" ? "#a79fab" : hair}
        strokeWidth={lashes ? 0.8 : 1.3}
        fill="none"
      />
    </g>
  );
}

function Face({ name }: { name: DollName }) {
  const { line, lip } = LOOK[name];
  return (
    <g strokeLinecap="round">
      <ellipse cx="-5.4" cy="-119.4" rx="2.4" ry="1.6" fill={lip} opacity=".22" />
      <ellipse cx="5.4" cy="-119.4" rx="2.4" ry="1.6" fill={lip} opacity=".22" />
      <Eye name={name} side={-1} />
      <Eye name={name} side={1} />
      <path
        d="M.7 -122.4 Q1.5 -119.6 .9 -118.9 Q0 -118.3 -.9 -118.9"
        stroke={line}
        strokeOpacity=".5"
        strokeWidth=".65"
        fill="none"
      />
      {name === "guardian" ? (
        <path
          d="M0 -117.6 C-1.8 -118.6 -4.4 -117.8 -5.2 -115.9 C-3 -116.4 -1.4 -116 0 -116.5 C1.4 -116 3 -116.4 5.2 -115.9 C4.4 -117.8 1.8 -118.6 0 -117.6 Z"
          fill={LOOK[name].hair}
        />
      ) : (
        <>
          <path d="M-3 -117 Q-1 -117.2 0 -116.7 Q1 -117.2 3 -117 Q0 -115.2 -3 -117 Z" fill={lip} />
          <path d="M-3 -117 Q0 -115.2 3 -117 Q0 -112.6 -3 -117 Z" fill={lip} />
          <path
            d="M-.9 -115.3 Q-.2 -115 .5 -115.3"
            stroke="#fff"
            strokeOpacity=".5"
            strokeWidth=".5"
          />
        </>
      )}
      {name === "guardian" && (
        <path d="M-2 -115.3 Q0 -114 2 -115.3" stroke={lip} strokeWidth="1" fill="none" />
      )}
      {name === "analyst" && (
        <g fill="#fff" fillOpacity=".14" stroke={GILT} strokeWidth=".8">
          <circle cx="-4" cy="-123.4" r="3.6" />
          <circle cx="4" cy="-123.4" r="3.6" />
          <path d="M-.4 -123.8 Q0 -124.4 .4 -123.8" fill="none" />
        </g>
      )}
      {name === "treasurer" && (
        <path
          d="M-6.8 -121 l1.4 .5 M6.8 -121 l-1.4 .5"
          stroke={line}
          strokeOpacity=".4"
          strokeWidth=".5"
        />
      )}
    </g>
  );
}

const Earrings = ({ name }: { name: DollName }) => {
  if (name === "scout" || name === "guardian") return null;
  const pearl = name === "treasurer";
  return (
    <>
      {[-9.2, 9.2].map((x) => (
        <circle
          key={x}
          cx={x}
          cy="-118"
          r={pearl ? 1.4 : 1.5}
          fill={pearl ? "#fffaf2" : "none"}
          stroke={pearl ? "#cbb8a6" : GILT}
          strokeWidth={pearl ? 0.4 : 0.9}
        />
      ))}
    </>
  );
};

export const SHOULDER = { x: 11.6, y: -103 };
export const ELBOW_Y = -83;

function Arm({ name, side }: { name: DollName; side: -1 | 1 }) {
  const x = SHOULDER.x * side + (name === "guardian" ? 1.6 * side : 0);
  const { skin, line, sleeve, cuff } = LOOK[name];
  const part = side < 0 ? "left" : "right";
  const lower = cuff === "wrist" ? sleeve : skin;
  const broad = name === "guardian" ? 1.2 : 0;
  const limb = (from: number, to: number, top: number, end: number, colour: string) => {
    const [a, b] = [top / 2, end / 2];
    const d = `M${x - a} ${from} A${a} ${a} 0 0 1 ${x + a} ${from} L${x + b} ${to} A${b} ${b} 0 0 1 ${x - b} ${to} Z`;
    return (
      <>
        <path d={d} fill={colour} stroke={INK} strokeOpacity=".3" strokeWidth=".7" />
        <path d={d} fill={colour === skin ? "url(#vinyl)" : "url(#cloth)"} />
      </>
    );
  };
  return (
    <g data-part={`${part}_${name}`} transform={`rotate(${-9 * side} ${x} ${SHOULDER.y})`}>
      <g data-part={`${part}fore_${name}`} transform={`rotate(${14 * side} ${x} ${ELBOW_Y})`}>
        <g fill={skin} stroke={INK} strokeOpacity=".3" strokeWidth=".45">
          <path
            d={`M${x - 1.9} -66 C${x - 3} -62 ${x - 2.6} -58 ${x - 0.8} -56 Q${x + 1.4} -55.4 ${x + 2} -58.6 L${x + 1.9} -66 Z`}
          />
          <path
            d={`M${x - 1.8 * side} -64.6 q${-2.4 * side} 2 ${-1.4 * side} 5 q${1.2 * side} .4 ${1.6 * side} -1.8 Z`}
          />
        </g>
        {limb(ELBOW_Y, -67.5, 4.5 + broad, 3.5 + broad, lower)}
        {cuff === "wrist" && <path d={`M${x - 2.6} -66.6 h5.2`} stroke={IVORY} strokeWidth="1.7" />}
      </g>
      {limb(SHOULDER.y + 0.6, ELBOW_Y, 6.4 + broad, 5 + broad, sleeve)}
      {cuff === "elbow" && (
        <path
          d={`M${x - 2.4} ${ELBOW_Y + 2.4} h4.8`}
          stroke={line}
          strokeOpacity=".45"
          strokeWidth=".6"
        />
      )}
    </g>
  );
}

/** About 143 tall. `data-part` marks what the loop moves. */
export function Doll({ name }: { name: DollName }) {
  const { skin } = LOOK[name];
  return (
    <g strokeLinecap="round" strokeLinejoin="round">
      <Hair name={name} front={false} />
      <Leg name={name} side={-1} />
      <Leg name={name} side={1} />
      <Lit
        by="vinyl"
        d="M-3.4 -115 H3.4 L3.8 -108 Q6 -106.6 7 -105.6 Q0 -99.6 -7 -105.6 Q-6 -106.6 -3.8 -108 Z"
        fill={skin}
      />
      <path
        d="M-3.4 -113 Q0 -108.6 3.4 -113 L3.5 -110.6 Q0 -107.6 -3.5 -110.6 Z"
        fill={INK}
        opacity=".22"
      />
      {DRESS[name]}
      <g data-part={`head_${name}`}>
        <ellipse cx="-9" cy="-122" rx="1.7" ry="2.6" fill={skin} />
        <ellipse cx="9" cy="-122" rx="1.7" ry="2.6" fill={skin} />
        <Lit
          by="vinyl"
          d={name === "guardian" || name === "scout" ? SQUARE_JAW : HEAD}
          fill={skin}
        />
        <g data-part={`face_${name}`}>
          <Face name={name} />
        </g>
        <Hair name={name} front />
        <Earrings name={name} />
        {HAT[name]}
      </g>
      <Arm name={name} side={-1} />
      <Arm name={name} side={1} />
    </g>
  );
}

export function Portrait({ name }: { name: DollName }) {
  return (
    <svg aria-hidden="true" viewBox="-21 -146 42 42" className="block size-full rounded-full">
      <rect x="-21" y="-146" width="42" height="42" fill="#f7c9a4" />
      <rect x="-21" y="-146" width="42" height="42" fill="url(#pool)" />
      <Doll name={name} />
    </svg>
  );
}
