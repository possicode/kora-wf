import type { Context } from "hono";
import { streamSSE } from "hono/streaming";
import type { RunChangedEvent } from "./types.js";

/** SSE 心跳间隔：防止空闲连接被中间层断开，也让断开的连接尽快被发现。 */
const HEARTBEAT_MS = 25_000;

type Listener = (event: RunChangedEvent) => void;

/** run 变化的进程内广播。board 不缓存任何状态，只把 engine 的通知转给已连接的前端。 */
export class RunEvents {
  readonly #listeners = new Set<Listener>();

  subscribe(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  publish(event: RunChangedEvent): void {
    for (const listener of this.#listeners) listener(event);
  }

  /** `GET /api/events`：保持连接，每次 publish 推送一条 `run-changed`。 */
  stream(c: Context): Response {
    return streamSSE(c, async (stream) => {
      const unsubscribe = this.subscribe((event) => {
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
}
