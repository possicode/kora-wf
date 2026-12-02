import { useEffect, useState } from "react";
import type { ApiError } from "../../cli/src/board/types.ts";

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

export async function getJson<T>(url: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url);
  } catch {
    throw new ApiFailure("offline", "无法连接 board 服务，请确认 `kora-wf board` 仍在运行");
  }
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const error = (body as ApiError | undefined)?.error;
    throw new ApiFailure(error?.code ?? "http", error?.message ?? `HTTP ${response.status}`);
  }
  return body as T;
}

export type Loadable<T> =
  | { state: "loading" }
  | { state: "ready"; data: T }
  | { state: "error"; error: ApiFailure };

/**
 * 请求 url，并在 refresh 变化时重拉；重拉期间保留上一次的结果，避免闪烁。
 * url 为 null 时不请求。
 */
export function useJson<T>(url: string | null, refresh: number): Loadable<T> {
  const [result, setResult] = useState<{ url: string | null; value: Loadable<T> }>({
    url,
    value: { state: "loading" },
  });

  useEffect(() => {
    if (url === null) return;
    let cancelled = false;
    getJson<T>(url).then(
      (data) => {
        if (!cancelled) setResult({ url, value: { state: "ready", data } });
      },
      (error: unknown) => {
        if (cancelled) return;
        const failure =
          error instanceof ApiFailure ? error : new ApiFailure("unknown", String(error));
        setResult({ url, value: { state: "error", error: failure } });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [url, refresh]);

  // url 切换后、新结果返回前，不展示旧 url 的数据
  return result.url === url ? result.value : { state: "loading" };
}

/**
 * 订阅 engine 经 board 转发的 run 变化。每次收到事件或断线重连成功，计数加一；
 * 页面以它作为重拉信号。board 不缓存状态，重拉即可拿到正确结果。
 */
export function useRunChanges(): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const source = new EventSource("/api/events");
    let opened = false;
    const bump = () => setTick((value) => value + 1);
    source.addEventListener("run-changed", bump);
    source.addEventListener("open", () => {
      // 首次连接不需要重拉；重连说明期间可能漏了通知
      if (opened) bump();
      opened = true;
    });
    return () => source.close();
  }, []);
  return tick;
}
