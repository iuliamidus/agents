// A run's state, worked out from its log. This is how a run carries on after
// waiting for a person: nothing has to stay in memory, so a restart loses nothing.
//
// Only for a run that stopped to ask. By then the item is chosen and nothing has
// been opened or paid.

import type { Event, Region, RunMode } from "@openhouse/schema";
import { type RunState, newState } from "./types.js";

export function rebuild(
  runId: string,
  log: Event[],
): { state: RunState; region: Region; mode: RunMode } {
  const [first] = log;
  if (first?.type !== "run.created") throw new Error("the log doesn't start at the beginning");
  const { brief_text, region, mode, shopper, exercise } = first.payload;
  const state = newState(runId, brief_text, shopper, exercise);

  for (const event of log) {
    switch (event.type) {
      case "brief.parsed":
        state.intent = event.payload.intent;
        break;
      case "scout.candidate_added":
        state.candidates.push(event.payload.quote);
        break;
      case "analyst.decided": {
        const { chosen, rationale, alternatives_rejected } = event.payload;
        state.chosen = state.candidates.find((q) => q.quote_id === chosen.quote_id) ?? null;
        state.reasons = { rationale, alternatives_rejected };
        break;
      }
      case "treasurer.store_checked": {
        const { store_price, result, detail, variant } = event.payload;
        state.storeCheck = { store_price, result, detail, variant };
        break;
      }
    }
  }
  if (!state.chosen) throw new Error("the log doesn't say what was chosen");
  return { state, region, mode };
}
