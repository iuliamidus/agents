// Writes down what each model call used and cost, in the run's own record.
//
// Wrapped around the client once, where a run is set up, so no role has to remember to
// do it and a new one can't forget. The numbers come from the API's reply: an agent is
// never asked what it cost.

import type { Emitter } from "./emit.js";
import type { LlmClient, LlmRequest, ModelCall } from "./llm.js";
import { PRICES_AS_OF, costOf } from "./prices.js";

export function metered(llm: LlmClient, emit: Emitter["emit"]): LlmClient {
  async function recording<R extends LlmRequest, T>(req: R, ask: (req: R) => Promise<T>) {
    const calls: ModelCall[] = [];
    try {
      return await ask({ ...req, onCall: (call) => calls.push(call) });
    } finally {
      // Whether or not it worked: a failed call can still have been charged for.
      for (const { model, usage } of calls) {
        await emit({
          actor: req.role === "intent" ? "system" : req.role,
          type: "model.called",
          payload: {
            model,
            usage,
            cost_micro_usd: usage && costOf(model, usage),
            prices_as_of: PRICES_AS_OF,
          },
        });
      }
    }
  }
  return {
    complete: (req) => recording(req, (r) => llm.complete(r)),
    parse: (req) => recording(req, (r) => llm.parse(r)),
  };
}
