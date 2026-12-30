import { describe, expect, it } from "vitest";
import { hostFrom, webOriginsFrom } from "./access.js";
import { createApp } from "./app.js";
import { createInMemoryDb } from "./db.js";

// No model is configured, so a request that gets through answers 503 and costs nothing.
const post = (path: string, headers: Record<string, string>, webOrigins?: string[]) =>
  createApp({ db: createInMemoryDb(), webOrigins }).request(path, {
    method: "POST",
    headers,
    body: JSON.stringify({ brief: "a kettle" }),
  });
const json = { "content-type": "application/json" };

describe("who may start something", () => {
  it.each([
    ["our own page", { ...json, origin: "http://localhost:3000" }],
    ["our own page, by address", { ...json, origin: "http://127.0.0.1:3000" }],
    ["the command line, which sends no origin", json],
  ])("lets in %s", async (_, headers) => {
    expect((await post("/runs", headers)).status).toBe(503);
  });

  it.each([
    ["another site", { ...json, origin: "https://evil.example" }],
    ["a site whose name only starts like ours", { ...json, origin: "http://localhost.evil.com" }],
    ["another site served from this computer", { ...json, origin: "http://localhost:8080" }],
    ["a page that hides where it is from", { ...json, origin: "null" }],
    // What a plain HTML form can send without the browser asking us first.
    ["a form", { "content-type": "text/plain" }],
    ["a request that doesn't say what it is", {}],
  ])("turns away %s", async (_, headers) => {
    expect((await post("/runs", headers)).status).toBe(403);
    expect((await post("/checkout_sessions", headers)).status).toBe(403);
  });

  it("lets in an address that was added on purpose, and then only those", async () => {
    const phone = webOriginsFrom({ OPENHOUSE_WEB_ORIGIN: "http://192.168.1.5:3000" });
    const from = (origin: string) => post("/runs", { ...json, origin }, phone);
    expect((await from("http://192.168.1.5:3000")).status).toBe(503);
    expect((await from("http://localhost:3000")).status).toBe(503);
    expect((await from("http://192.168.1.6:3000")).status).toBe(403);
  });

  it("leaves reading alone", async () => {
    const res = await createApp({ db: createInMemoryDb() }).request("/runs", {
      headers: { origin: "https://evil.example" },
    });
    expect(res.status).toBe(200);
    // Without this header, a browser won't show the reply to the other site.
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });
});

it("listens on this computer only, unless told otherwise", () => {
  expect(hostFrom({})).toBe("127.0.0.1");
  expect(hostFrom({ OPENHOUSE_HOST: "" })).toBe("127.0.0.1");
  expect(hostFrom({ OPENHOUSE_HOST: "0.0.0.0" })).toBe("0.0.0.0");
});
