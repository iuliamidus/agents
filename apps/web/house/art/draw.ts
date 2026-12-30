// Small helpers shared by the drawings.

export const INK = "#2a2430";
export const GILT = "url(#gilt)";
export const SHELL = "#fff6ea";
export const OAK = "#c08e5f";
export const TEAK = "#8a5a38";
export const BRONZE = "#4b3a33";

export const times = <T>(n: number, draw: (i: number) => T) =>
  Array.from({ length: n }, (_, i) => draw(i));

/** One decimal, so the server and every browser write the same path. */
export const r1 = (n: number) => Math.round(n * 10) / 10;

/** Looks random, but is the same every time the page is drawn. */
export const scatter = (i: number, salt = 1) => {
  let n = Math.imul(i + 1, 374761393) ^ Math.imul(salt + 7, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
};
