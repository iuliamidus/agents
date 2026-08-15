// Minimal, best-effort robots.txt gate. We only honor the `User-agent: *` group
// and its `Disallow` prefixes — enough to respect a site that asks us to stay out
// of a path, without pulling in a full robots parser (dependency diet). If
// robots.txt is missing or unfetchable, the convention is "allowed".
//
// This is deliberately conservative about what it CAN do, not permissive about
// what it ignores: when in doubt we err toward not fetching.

export type TextGetter = (url: string) => Promise<string | null>;

const defaultGetText: TextGetter = async (url) => {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
};

// Parse the Disallow prefixes that apply to `User-agent: *`.
function parseWildcardDisallows(robotsTxt: string): string[] {
  const disallows: string[] = [];
  let inWildcardGroup = false;
  for (const rawLine of robotsTxt.split("\n")) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (line === "") continue;
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (field === "user-agent") {
      inWildcardGroup = value === "*";
    } else if (field === "disallow" && inWildcardGroup) {
      if (value !== "") disallows.push(value); // empty Disallow = allow everything
    }
  }
  return disallows;
}

export function createRobotsGate(getText: TextGetter = defaultGetText) {
  // Cache the parsed Disallow list per origin so we fetch robots.txt once per host.
  const cache = new Map<string, string[]>();

  async function disallowsFor(origin: string): Promise<string[]> {
    const cached = cache.get(origin);
    if (cached) return cached;
    const txt = await getText(`${origin}/robots.txt`);
    const rules = txt ? parseWildcardDisallows(txt) : [];
    cache.set(origin, rules);
    return rules;
  }

  return {
    async isAllowed(url: string): Promise<boolean> {
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        return false;
      }
      const rules = await disallowsFor(parsed.origin);
      const path = parsed.pathname + parsed.search;
      return !rules.some((prefix) => path.startsWith(prefix));
    },
  };
}

export type RobotsGate = ReturnType<typeof createRobotsGate>;
