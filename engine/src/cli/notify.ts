import { request } from "node:http";
import {
  BOARD_HOST,
  BOARD_NOTIFY_PATH,
  BOARD_PORT,
  type BoardNotifyRequest,
} from "@possicode/kora-wf-board-contract";

/**
 * 通知本机工作流面板（`kora-wf board`）run 已变化。
 * 地址、路径与请求体类型见 board/contract/src/protocol.ts。
 * 这是附带动作：面板未启动、超时、非 2xx 等任何失败都按完成处理，不抛错、不拖住进程退出。
 */
const TIMEOUT_MS = 300;

export function notifyBoard(
  workspaceRoot: string,
  runId: string,
  port: number = BOARD_PORT,
): Promise<void> {
  const payload: BoardNotifyRequest = { workspace_root: workspaceRoot, run_id: runId };
  const body = JSON.stringify(payload);
  return new Promise((resolve) => {
    const req = request(
      {
        host: BOARD_HOST,
        port,
        path: BOARD_NOTIFY_PATH,
        method: "POST",
        // 不复用连接：响应后套接字立即关闭，不延迟进程退出
        agent: false,
        timeout: TIMEOUT_MS,
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(body),
        },
      },
      (res) => {
        res.resume();
        res.on("end", () => resolve());
        res.on("error", () => resolve());
      },
    );
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve());
    req.end(body);
  });
}
