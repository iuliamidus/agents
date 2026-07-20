import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";

const app = new Hono();

app.get("/healthz", (c) => c.json({ ok: true }));

app.get("/events", (c) =>
  streamSSE(c, async (stream) => {
    await stream.writeSSE({ event: "hello", data: JSON.stringify({ ready: true }) });
    while (!stream.aborted) {
      await stream.sleep(15_000);
      await stream.writeSSE({ event: "heartbeat", data: JSON.stringify({ ts: Date.now() }) });
    }
  }),
);

const port = Number(process.env.PORT ?? 3001);
serve({ fetch: app.fetch, port }, ({ port }) => {
  console.log(`server listening on http://localhost:${port}`);
});
