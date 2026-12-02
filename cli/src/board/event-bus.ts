import type { RunChangedEvent } from "./contract.js";

type Listener = (event: RunChangedEvent) => void;

/** run 变化的进程内广播。board 不缓存任何状态，只把 engine 的通知转给已连接的前端。 */
export class EventBus {
  readonly #listeners = new Set<Listener>();

  subscribe(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  publish(event: RunChangedEvent): void {
    for (const listener of this.#listeners) listener(event);
  }
}
