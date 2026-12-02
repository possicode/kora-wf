import { useEffect, useState } from "react";
import type { ApiError, RunChangedEvent } from "../../cli/src/board/types.ts";

export type * from "../../cli/src/board/types.ts";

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
export interface ApiRequest {
  path: string;
  body?: Record<string, unknown>;
}

export async function postJson<T>({ path, body }: ApiRequest): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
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

export type Loadable<T> =
  | { state: "loading" }
  | { state: "ready"; data: T }
  | { state: "error"; error: ApiFailure };

/**
 * 发起请求，并在 refresh 变化时重发；重发期间保留上一次的结果，避免闪烁。
 * request 为 null 时不请求。
 */
export function useJson<T>(request: ApiRequest | null, refresh: number): Loadable<T> {
  const key = request === null ? null : JSON.stringify([request.path, request.body ?? {}]);
  const [result, setResult] = useState<{ key: string | null; value: Loadable<T> }>({
    key,
    value: { state: "loading" },
  });

  useEffect(() => {
    if (request === null) return;
    let cancelled = false;
    postJson<T>(request).then(
      (data) => {
        if (!cancelled) setResult({ key, value: { state: "ready", data } });
      },
      (error: unknown) => {
        if (cancelled) return;
        const failure =
          error instanceof ApiFailure ? error : new ApiFailure("unknown", String(error));
        setResult({ key, value: { state: "error", error: failure } });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [key, refresh]);

  // 请求变化后、新结果返回前，不展示旧请求的数据
  return result.key === key ? result.value : { state: "loading" };
}

/**
 * 订阅 engine 经 board 转发的 run 变化，返回重拉信号。
 * - 不传 runId：任意 run 变化都计数（列表页）。
 * - 传 runId：只有该 run 的变化才计数（详情页）。
 * 断线重连成功一律计数一次，因为期间可能漏过通知。
 */
export function useRunChanges(runId?: string): number {
  const [tick, setTick] = useState(0);
  const filter = runId ?? null;

  useEffect(() => {
    const source = new EventSource("/api/events");
    let opened = false;
    const bump = () => setTick((value) => value + 1);

    const onRunChanged = (event: Event) => {
      if (filter === null) return bump();
      try {
        const payload = JSON.parse((event as MessageEvent<string>).data) as RunChangedEvent;
        if (payload.run_id === filter) bump();
      } catch {
        // 事件格式异常时保守重拉，避免漏更新
        bump();
      }
    };

    source.addEventListener("run-changed", onRunChanged);
    source.addEventListener("open", () => {
      // 首次连接不需要重拉；重连说明期间可能漏了通知
      if (opened) bump();
      opened = true;
    });
    return () => source.close();
  }, [filter]);

  return tick;
}
