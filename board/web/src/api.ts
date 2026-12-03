import {
  BOARD_EVENT,
  GENERAL_RES_CODE,
  type ApiResponse,
  type RunChangedEvent,
} from "@possicode/kora-wf-board-contract";

/** 前端自身产生的失败码，取负数以免与服务端响应码（board/contract/src/codes.ts）冲突。 */
export const CLIENT_ERROR = {
  /** 连不上 board 服务 */
  offline: -1,
  /** 响应体不是 ApiResponse */
  badResponse: -2,
  /** 其他未预期异常 */
  unknown: -3,
} as const;

/** 接口错误：带失败码，供页面区分展示。 */
export class ApiFailure extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * 一次接口调用。除 SSE（`/api/events`）外，board 接口统一 POST，参数全部走请求体；
 * 响应统一为 `{ code, msg, data }`，`code` 为 0 时返回 data，否则抛 ApiFailure。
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
    throw new ApiFailure(CLIENT_ERROR.offline, "无法连接 board 服务，请确认 `kora-wf board` 仍在运行");
  }
  const result = (await response.json().catch(() => undefined)) as ApiResponse<T> | undefined;
  if (typeof result?.code !== "number") {
    throw new ApiFailure(CLIENT_ERROR.badResponse, `Unexpected response (HTTP ${response.status})`);
  }
  if (result.code !== GENERAL_RES_CODE.SUCCESS.code) throw new ApiFailure(result.code, result.msg);
  return result.data;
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

  source.addEventListener(BOARD_EVENT.RUN_CHANGED, onRunChanged);
  source.addEventListener("open", () => {
    // 首次连接不需要重拉；重连说明期间可能漏了通知
    if (opened) onChange();
    opened = true;
  });
  return () => source.close();
}
