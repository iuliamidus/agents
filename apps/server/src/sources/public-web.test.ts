import { describe, expect, it } from "vitest";
import { createPageGetter, createWeb, isPublicAddress } from "./public-web.js";

describe("isPublicAddress", () => {
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.31.0.1",
    "192.168.1.1",
    "169.254.169.254", // cloud metadata
    "100.64.0.1",
    "0.0.0.0",
    "255.255.255.255",
    "::1",
    "::",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "fe80::1",
    "fd00::1",
    "2002:7f00:1::",
    "64:ff9b::7f00:1",
    "not an address",
  ])("refuses %s", (ip) => expect(isPublicAddress(ip)).toBe(false));

  it.each(["1.1.1.1", "172.32.0.1", "2606:4700:4700::1111"])("accepts %s", (ip) =>
    expect(isPublicAddress(ip)).toBe(true),
  );
});

describe("the page getter", () => {
  // These run the real fetcher. Nothing leaves the machine: each is refused first.
  it.each([
    "https://127.0.0.1/",
    "https://2130706433/", // 127.0.0.1 as one number
    "https://[::1]/",
    "https://localhost/", // a name that resolves to a private address
    "http://shop.example/",
    "https://shop.example:8443/",
    "https://user:pass@shop.example/",
    "file:///etc/passwd",
  ])("refuses %s", async (url) => {
    await expect(createPageGetter()(url)).rejects.toThrow(/refused|robots/);
  });

  type Reply = { status: number; location: string | null; text: string };
  const web = (pages: Record<string, Partial<Reply>>) => {
    const asked: string[] = [];
    const get = createPageGetter(async (url) => {
      asked.push(url.href);
      return { status: 404, location: null, text: "", ...pages[url.href] };
    });
    return { get, asked };
  };

  it("re-checks every redirect", async () => {
    const { get, asked } = web({
      "https://shop.example/p": { status: 302, location: "https://169.254.169.254/latest" },
    });
    await expect(get("https://shop.example/p")).rejects.toThrow(/not a public address/);
    expect(asked.some((u) => u.includes("169.254"))).toBe(false);
  });

  it("follows an ordinary redirect and reports where it landed", async () => {
    const { get } = web({
      "https://shop.example/p": { status: 301, location: "/products/p" },
      "https://shop.example/products/p": { status: 200, text: "hello" },
    });
    expect(await get("https://shop.example/p")).toEqual({
      url: "https://shop.example/products/p",
      text: "hello",
    });
  });

  it("doesn't fetch what robots.txt disallows", async () => {
    const { get, asked } = web({
      "https://shop.example/robots.txt": { status: 200, text: "User-agent: *\nDisallow: /p" },
    });
    await expect(get("https://shop.example/p")).rejects.toThrow(/robots/);
    expect(asked).toEqual(["https://shop.example/robots.txt"]);
  });

  it("stays out when robots.txt can't be read because the site is failing", async () => {
    const { get } = web({ "https://shop.example/robots.txt": { status: 503 } });
    await expect(get("https://shop.example/p")).rejects.toThrow(/robots/);
  });

  describe("sending a question to a shop", () => {
    const shop = (replies: Record<string, Partial<Reply>>) => {
      const sent: string[] = [];
      const { postJson } = createWeb(async (url, _signal, body) => {
        if (body) sent.push(`${url.href} ${body}`);
        return { status: 404, location: null, text: "", ...replies[url.href] };
      });
      return { postJson, sent };
    };
    const ASK = "https://shop.example/api/ucp/mcp";

    it("sends it, and hands back whatever came", async () => {
      const { postJson, sent } = shop({ [ASK]: { status: 200, text: "{}" } });
      expect(await postJson(ASK, { a: 1 })).toEqual({ status: 200, text: "{}" });
      expect(sent).toEqual([`${ASK} {"a":1}`]);
    });

    it("follows the same rules as reading a page", async () => {
      const { postJson, sent } = shop({
        "https://shop.example/robots.txt": { status: 200, text: "User-agent: *\nDisallow: /api" },
      });
      await expect(postJson(ASK, {})).rejects.toThrow(/robots/);
      await expect(postJson("https://127.0.0.1/x", {})).rejects.toThrow(/refused/);
      await expect(postJson("http://shop.example/x", {})).rejects.toThrow(/refused/);
      expect(sent).toEqual([]);
    });

    it("isn't passed on to wherever the shop points", async () => {
      const { postJson, sent } = shop({
        [ASK]: { status: 307, location: "https://169.254.169.254/" },
      });
      expect((await postJson(ASK, {})).status).toBe(307);
      expect(sent).toHaveLength(1);
    });
  });

  it("gives up on a redirect loop", async () => {
    const { get } = web({ "https://shop.example/p": { status: 302, location: "/p" } });
    await expect(get("https://shop.example/p")).rejects.toThrow(/too many redirects/);
  });
});
