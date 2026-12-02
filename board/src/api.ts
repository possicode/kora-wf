import type { ApiError, RunChangedEvent } from "./contract.ts";

/** 接口错误：带服务端错误码，供页面区分展示。 */
export class ApiFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/**
 * 一次接口调用。除 SSE（`/api/events`）外，board 接口统一 POST，参数全部走请求体。
 */
export async function postJson<T>(path: string, body: Record<string, unknown> = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiFailure("offline", "无法连接 board 服务，请确认 `kora-wf board` 仍在运行");
  }
  const document: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const error = (document as ApiError | undefined)?.error;
    throw new ApiFailure(error?.code ?? "http", error?.message ?? `HTTP ${response.status}`);
  }
  return document as T;
}

/**
 * 订阅 engine 经 board 转发的 run 变化。
 * - runId 为 null：任意 run 变化都触发（列表页）。
 * - 传 runId：只有该 run 的变化才触发（详情页）。
 * 断线重连成功一律触发一次，因为期间可能漏过通知。返回取消函数。
 */
export function subscribeRunChanges(runId: string | null, onChange: () => void): () => void {
  const source = new EventSource("/api/events");
  let opened = false;

  const onRunChanged = (event: Event) => {
    if (runId === null) return onChange();
    try {
      const payload = JSON.parse((event as MessageEvent<string>).data) as RunChangedEvent;
      if (payload.run_id === runId) onChange();
    } catch {
      // 事件格式异常时保守重拉，避免漏更新
      onChange();
    }
  };

  source.addEventListener("run-changed", onRunChanged);
  source.addEventListener("open", () => {
    // 首次连接不需要重拉；重连说明期间可能漏了通知
    if (opened) onChange();
    opened = true;
  });
  return () => source.close();
}
