import { request } from "node:http";

/**
 * 通知本机工作流面板（`kora-wf board`）run 已变化。
 * 面板固定监听 127.0.0.1:BOARD_PORT，与 cli/src/board/index.ts 的 BOARD_PORT 保持一致。
 * 这是附带动作：面板未启动、超时、非 2xx 等任何失败都按完成处理，不抛错、不拖住进程退出。
 */
export const BOARD_PORT = 4173;
const TIMEOUT_MS = 300;

export function notifyBoard(
  workspaceRoot: string,
  runId: string,
  port: number = BOARD_PORT,
): Promise<void> {
  const body = JSON.stringify({ workspace_root: workspaceRoot, run_id: runId });
  return new Promise((resolve) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        path: "/api/notify",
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
