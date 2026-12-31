// What a call costs, from Anthropic's list prices. Docs read before writing this:
//   https://platform.claude.com/docs/en/about-claude/pricing
//
// The exact bill can differ: a discount or a data-residency setting isn't visible from
// here. Every cost is stored with the date of the prices behind it.

import type { ModelUsage } from "./llm.js";

export const PRICES_AS_OF = "2026-12-31";

// Dollars per million tokens, which is the same number as millionths of a dollar per
// token. Cache writes are the five-minute kind, the only one we ask for.
interface Price {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}
const OPUS_5_5: Price = { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 };
const SONNET_5_5: Price = { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 };
const PRICES: Record<string, Price> = {
  "claude-opus-5-6": OPUS_5_5,
  "claude-opus-5-5": OPUS_5_5,
  "claude-opus-5": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-sonnet-5-6": SONNET_5_5,
  "claude-sonnet-5-5": SONNET_5_5,
  "claude-sonnet-5": { ...SONNET_5_5, cacheRead: 0.2 },
  "claude-haiku-4-5": { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 },
};
const PER_WEB_SEARCH = 10_000; // $10 per thousand

/** In millionths of a US dollar, rounded up. Null for a model with no price here. */
export function costOf(model: string, used: ModelUsage): number | null {
  const price = PRICES[model.replace(/-\d{8}$/, "")];
  if (!price) return null;
  const exact =
    used.input_tokens * price.input +
    used.output_tokens * price.output +
    used.cache_read_tokens * price.cacheRead +
    used.cache_write_tokens * price.cacheWrite +
    used.web_searches * PER_WEB_SEARCH;
  // Without the nudge, 700 × 0.1 is 70.00000000000001 and rounds up to 71.
  return Math.ceil(exact - 1e-6);
}
