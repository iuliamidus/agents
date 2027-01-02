// The shapes the models must return.
//
// These are deliberately *not* the domain types from @openhouse/schema, and the
// distinction is worth keeping straight:
//
//   * these schemas are a contract with the model — "fill this in";
//   * @openhouse/schema is the contract with the system — "this is what we store
//     and render", enforced by validateEvent at the emitter.
//
// Every model output crosses that boundary and is re-validated on the way in, so
// a model that returns something plausible-but-wrong still cannot corrupt the
// event log. Keeping them separate also means the model's output contract can be
// loosened or tightened for prompting reasons without touching the audit schema.
//
// They import from `zod/v4` because that is what the Anthropic SDK's
// zodOutputFormat helper types against; zod 3.25 ships both APIs. The domain
// schema stays on classic zod.

import { z } from "zod/v4";

// ── Intent parsing ──────────────────────────────────────────────────────────
//
// Mirrors @openhouse/schema's Intent. Money is minor units of the run's
// currency, which the prompt states — the model never picks a currency, because
// the region already did.
export const IntentOutput = z.object({
  item: z.string().describe("Short searchable noun phrase, in the words a shop would use"),
  constraints: z.array(z.string()).describe("Hard requirements a purchase must satisfy"),
  preferences: z.array(z.string()).describe("Soft desires that make one option better"),
  budget_minor: z
    .number()
    .int()
    .nullable()
    .describe("Maximum the shopper will pay, in minor units, or null if none was stated"),
  // "any" and null differ: "any" overrides a saved "new only", and silence doesn't.
  condition: z
    .enum(["new", "secondhand", "any"])
    .nullable()
    .describe(
      "Whether the request itself asks for new or second-hand: 'secondhand' for used, pre-owned or vintage, 'any' if it says either is fine. Null if it doesn't say, which is usual",
    ),
});
export type IntentOutput = z.infer<typeof IntentOutput>;

// ── Analyst decision ────────────────────────────────────────────────────────
//
// The shape behind analyst.decided — or analyst.declined, when
// `chosen_product_id` is null. `alternatives_rejected` is required and the
// prompt explains why: it is what makes the purchase auditable rather than
// merely recorded. Without the null, the Analyst could only ever pick the least
// bad candidate, which is how a dutch-oven brief once bought coffee.
export const AnalystOutput = z.object({
  // Named for the prompt, which says chosen_product_id. The value is a quote_id;
  // both names change together when the prompt in Langfuse is next updated.
  chosen_product_id: z
    .string()
    .nullable()
    .describe("id of the chosen candidate, exactly as given, or null to buy nothing"),
  score: z.number().describe("0-100 confidence in this decision"),
  rationale: z
    .string()
    .describe(
      "Why this item, referring to the specific need it meets — or, when declining, what every candidate lacks. Two or three sentences. State as fact only what the listing says",
    ),
  caveat: z
    .string()
    .nullable()
    .describe(
      "What the shopper should know before paying for the chosen item, in one plain sentence of at most 25 words: second-hand, condition not stated, something the brief asked for that it lacks or the listing doesn't confirm. It is shown beside the button to pay, so use only what this candidate's own fields say, never what such items are usually like, not even as a 'may be'. If something that matters isn't there, say only that the listing doesn't mention it, unless description_cut_short is true: then the rest may say, so leave it out. Its size and colour are already shown, so leave them out unless the brief asked for different ones. Null if there is nothing that would change a careful shopper's mind, or when declining",
    ),
  criteria: z
    .array(z.object({ name: z.string(), weight: z.number() }))
    .describe("What was weighed, and how heavily"),
  alternatives_rejected: z
    .array(
      z.object({
        product_id: z.string(),
        score: z.number().nullable(),
        // Length is time: everything written here is waited for.
        reason: z
          .string()
          .describe(
            "The deciding reason in one sentence of at most 20 words, not 'not the best fit'. Check it against the title as well as the description, and where description_cut_short is true don't count anything as missing",
          ),
      }),
    )
    .describe("Every serious candidate not chosen, each with a real reason"),
});
export type AnalystOutput = z.infer<typeof AnalystOutput>;
