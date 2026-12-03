import { useEffect, useRef, useState } from "react";
import { ApiFailure, CLIENT_ERROR } from "../api.ts";

export type Loadable<T> =
  | { state: "loading" }
  | { state: "ready"; data: T }
  | { state: "error"; error: ApiFailure };

/**
 * 加载 key 对应的数据，并在 key 或 refresh 变化时重发；重发期间保留上一次的结果，避免闪烁。
 * - key 变化后、新结果返回前不展示旧数据；
 * - 过期响应丢弃。
 * 载入函数存在 ref 里，effect 只依赖 [key, refresh]，调用方不必写 useCallback。
 */
export function useQuery<T>(key: string, load: () => Promise<T>, refresh: number): Loadable<T> {
  const loadRef = useRef(load);
  const [result, setResult] = useState<{ key: string; value: Loadable<T> }>({
    key,
    value: { state: "loading" },
  });

  // 先于下面的请求 effect 执行，保证请求拿到本次渲染的 load
  useEffect(() => {
    loadRef.current = load;
  });

  useEffect(() => {
    let cancelled = false;
    loadRef.current().then(
      (data) => {
        if (!cancelled) setResult({ key, value: { state: "ready", data } });
      },
      (error: unknown) => {
        if (cancelled) return;
        const failure =
          error instanceof ApiFailure ? error : new ApiFailure(CLIENT_ERROR.unknown, String(error));
        setResult({ key, value: { state: "error", error: failure } });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [key, refresh]);

  return result.key === key ? result.value : { state: "loading" };
}
