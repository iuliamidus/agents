// robots.txt, per RFC 9309 (https://www.rfc-editor.org/rfc/rfc9309): the group
// that names our bot wins over `*`, several user agents may share one group, the
// longest matching rule decides, and `*` and `$` are honoured in paths.
//
// It matters more now that a model picks which pages we ask for. Nobody has
// looked at these sites first, so the file is the only say their owner gets.

export type TextGetter = (url: string) => Promise<string | null>;

/** Our product token, matching the User-Agent header. */
export const BOT_NAME = "openhousebot";

// Returned by a getter when a site's robots.txt could not be read because the
// site is failing. RFC 9309 §2.3.1.4: assume everything is disallowed.
export const DISALLOW_ALL = "User-agent: *\nDisallow: /";

const defaultGetText: TextGetter = async (url) => {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
};

interface Rule {
  allow: boolean;
  path: string;
}

export function rulesFor(robotsTxt: string, bot = BOT_NAME): Rule[] {
  const named: Rule[] = [];
  const wildcard: Rule[] = [];
  let namesUs = false;
  let agents: string[] = [];
  let readingAgents = false;

  for (const rawLine of robotsTxt.split(/\r\n|\r|\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (field === "user-agent") {
      // Consecutive user-agent lines share the rules that follow them.
      if (!readingAgents) agents = [];
      readingAgents = true;
      const agent = value.toLowerCase().split("/")[0]?.trim() ?? "";
      agents.push(agent);
      if (agent === bot) namesUs = true;
    } else if (field === "allow" || field === "disallow") {
      readingAgents = false;
      if (value === "") continue; // an empty Disallow allows everything
      const rule = { allow: field === "allow", path: value };
      if (agents.includes(bot)) named.push(rule);
      if (agents.includes("*")) wildcard.push(rule);
    }
  }
  // A group that names us replaces the `*` group, even when it has no rules.
  return namesUs ? named : wildcard;
}

// Matched by hand rather than through a RegExp: the pattern is a stranger's, and
// a string of `*`s turned into `.*.*.*` is an easy way to hang us.
function matches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith("$");
  const parts = (anchored ? pattern.slice(0, -1) : pattern).split("*");
  const first = parts[0] ?? "";
  if (!path.startsWith(first)) return false;
  if (parts.length === 1) return !anchored || path === first;

  let at = first.length;
  for (const part of parts.slice(1, -1)) {
    const found = path.indexOf(part, at);
    if (found === -1) return false;
    at = found + part.length;
  }
  const last = parts[parts.length - 1] ?? "";
  if (anchored) return path.length - last.length >= at && path.endsWith(last);
  return path.indexOf(last, at) !== -1;
}

export function isPathAllowed(rules: Rule[], path: string): boolean {
  let best: Rule | null = null;
  for (const rule of rules) {
    if (!matches(rule.path, path)) continue;
    const longer = !best || rule.path.length > best.path.length;
    const tieGoesToAllow = best && rule.path.length === best.path.length && rule.allow;
    if (longer || tieGoesToAllow) best = rule;
  }
  return best?.allow ?? true;
}

export function createRobotsGate(getText: TextGetter = defaultGetText) {
  // Cache the parsed rules per origin so we fetch robots.txt once per host.
  const cache = new Map<string, Rule[]>();

  async function rulesAt(origin: string): Promise<Rule[]> {
    const cached = cache.get(origin);
    if (cached) return cached;
    const txt = await getText(`${origin}/robots.txt`);
    const rules = txt ? rulesFor(txt) : [];
    cache.set(origin, rules);
    return rules;
  }

  return {
    async isAllowed(url: string): Promise<boolean> {
      if (!URL.canParse(url)) return false;
      const parsed = new URL(url);
      return isPathAllowed(await rulesAt(parsed.origin), parsed.pathname + parsed.search);
    },
  };
}

export type RobotsGate = ReturnType<typeof createRobotsGate>;
