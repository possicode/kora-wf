/**
 * board 与 engine 共用的线上常量：监听地址、接口路径、推送事件名。
 *
 * 只允许常量与类型：不 import 任何包，不出现 `node:*` 与 DOM 全局。
 */

/** 只监听本机回环地址，不对局域网暴露。 */
export const BOARD_HOST = "127.0.0.1";
/** 固定端口：engine 写命令成功后向它上报。 */
export const BOARD_PORT = 4173;

/** 列表页每页 run 条数。 */
export const BOARD_RUN_PAGE_SIZE = 8;

export const BOARD_API_PREFIX = "/api";
export const BOARD_NOTIFY_ROUTE = "/notify";
export const BOARD_NOTIFY_PATH = `${BOARD_API_PREFIX}${BOARD_NOTIFY_ROUTE}`;

/** 推送事件名；新增事件时同时补 BoardEvents 的一行。 */
export const BOARD_EVENT = {
  RUN_CHANGED: "run-changed",
} as const;

/** `POST /api/notify` 的请求体：engine 写命令成功后上报。 */
export interface BoardNotifyRequest {
  workspace_root: string;
  run_id: string;
}
