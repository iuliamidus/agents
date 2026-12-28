import { describe, expect, it } from "vitest";
import { createRobotsGate, isPathAllowed, rulesFor } from "./robots.js";

const allowed = (txt: string, path: string) => isPathAllowed(rulesFor(txt), path);

describe("robots.txt", () => {
  // The first three are defects from the 2026-12-28 audit: each was fetched anyway.
  it("applies rules shared by several user agents", () => {
    const txt = "User-agent: *\nUser-agent: otherbot\nDisallow: /private";
    expect(allowed(txt, "/private/x")).toBe(false);
    expect(allowed(txt, "/public")).toBe(true);
  });

  it("obeys a group that names our bot, instead of the * group", () => {
    const txt = "User-agent: OpenHouseBot\nDisallow: /\n\nUser-agent: *\nDisallow:";
    expect(allowed(txt, "/products/a")).toBe(false);
    const free = "User-agent: *\nDisallow: /\n\nUser-agent: openhousebot/0.1\nDisallow:";
    expect(allowed(free, "/products/a")).toBe(true);
  });

  it("understands * and $ in paths", () => {
    const txt = "User-agent: *\nDisallow: /*/cart\nDisallow: /*.pdf$\nDisallow: /*?sort=";
    expect(allowed(txt, "/uk/cart")).toBe(false);
    expect(allowed(txt, "/files/a.pdf")).toBe(false);
    expect(allowed(txt, "/files/a.pdf.html")).toBe(true);
    expect(allowed(txt, "/shop?sort=price")).toBe(false);
    expect(allowed(txt, "/shop")).toBe(true);
  });

  it("lets the longest rule decide, and Allow win a tie", () => {
    const txt = "User-agent: *\nDisallow: /p\nAllow: /products\nDisallow: /x\nAllow: /x";
    expect(allowed(txt, "/products/a")).toBe(true);
    expect(allowed(txt, "/private")).toBe(false);
    expect(allowed(txt, "/x")).toBe(true);
  });

  it("isn't hung by a pattern full of wildcards", () => {
    const txt = `User-agent: *\nDisallow: /${"*a".repeat(500)}$`;
    const start = Date.now();
    allowed(txt, `/${"a".repeat(5000)}b`);
    expect(Date.now() - start).toBeLessThan(500);
  });

  it("reads each site's file once", async () => {
    let reads = 0;
    const gate = createRobotsGate(async () => {
      reads++;
      return null;
    });
    await gate.isAllowed("https://a.example/1");
    await gate.isAllowed("https://a.example/2");
    expect(reads).toBe(1);
  });
});
