import type { Context } from "hono";
import { streamSSE } from "hono/streaming";
import { BOARD_EVENT, type BoardEvents } from "@possicode/kora-wf-board-contract";
import type { EventBus } from "../events/event-bus.ts";

/** SSE 心跳间隔：防止空闲连接被中间层断开，也让断开的连接尽快被发现。 */
const HEARTBEAT_MS = 25_000;

/** 转发给前端的事件；新增推送事件时在这里加一项。 */
const FORWARDED: (keyof BoardEvents)[] = [BOARD_EVENT.RUN_CHANGED];

/** `GET /api/events`：保持连接，EventBus 每次 publish 推送一条同名 SSE 事件。 */
export function streamRunEvents(context: Context, bus: EventBus): Response {
  return streamSSE(context, async (stream) => {
    const unsubscribes = FORWARDED.map((event) =>
      bus.subscribe(event, (payload) => {
        void stream.writeSSE({ event, data: JSON.stringify(payload) });
      }),
    );
    const heartbeat = setInterval(() => {
      void stream.write(": ping\n\n");
    }, HEARTBEAT_MS);

    await new Promise<void>((resolve) => {
      stream.onAbort(() => {
        clearInterval(heartbeat);
        for (const unsubscribe of unsubscribes) unsubscribe();
        resolve();
      });
    });
  });
}
