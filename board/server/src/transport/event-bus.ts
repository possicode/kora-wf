import type { BoardEvents } from "@possicode/kora-wf-board-contract";

/** 事件名 → 监听函数（泛型在 Set 里被擦除，取出时由调用方的 K 保证类型）。 */
type Listeners = Map<keyof BoardEvents, Set<(payload: never) => void>>;

/**
 * 按事件名分组的进程内广播。board 不缓存任何状态，只把 engine 的通知转给已连接的前端。
 * 事件名与数据形状见 @possicode/kora-wf-board-contract 的 BoardEvents。
 */
export class EventBus {
  readonly #listeners: Listeners = new Map();

  /** 订阅某个事件，返回取消函数。 */
  subscribe<K extends keyof BoardEvents>(
    event: K,
    listener: (payload: BoardEvents[K]) => void,
  ): () => void {
    const listeners = this.#listeners.get(event) ?? new Set();
    this.#listeners.set(event, listeners);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) this.#listeners.delete(event);
    };
  }

  /** 广播给该事件的全部订阅者。 */
  publish<K extends keyof BoardEvents>(event: K, payload: BoardEvents[K]): void {
    for (const listener of this.#listeners.get(event) ?? []) {
      // Set 里存的是擦掉泛型的监听函数；事件名已保证 payload 类型，这里补回 K
      (listener as (payload: BoardEvents[K]) => void)(payload);
    }
  }
}
