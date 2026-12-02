import type { Context } from "hono";
import { streamSSE } from "hono/streaming";
import type { EventBus } from "./event-bus.js";

/** SSE 心跳间隔：防止空闲连接被中间层断开，也让断开的连接尽快被发现。 */
const HEARTBEAT_MS = 25_000;

/** `GET /api/events`：保持连接，每次 publish 推送一条 `run-changed`。 */
export function streamRunEvents(c: Context, bus: EventBus): Response {
  return streamSSE(c, async (stream) => {
    const unsubscribe = bus.subscribe((event) => {
      void stream.writeSSE({ event: "run-changed", data: JSON.stringify(event) });
    });
    const heartbeat = setInterval(() => {
      void stream.write(": ping\n\n");
    }, HEARTBEAT_MS);

    await new Promise<void>((resolve) => {
      stream.onAbort(() => {
        clearInterval(heartbeat);
        unsubscribe();
        resolve();
      });
    });
  });
}
