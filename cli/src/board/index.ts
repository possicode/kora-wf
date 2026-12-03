import { existsSync } from "node:fs";
import { once } from "node:events";
import path from "node:path";
import { styleText } from "node:util";
import { serve } from "@hono/node-server";
import { errorMessage } from "./errors.js";
import { createBoardApp } from "./server/app.js";
import { EventBus } from "./server/event-bus.js";
import { createWorkspace } from "./workspace.js";

/** 只监听本机回环地址，不对局域网暴露 */
const HOST = "127.0.0.1";
/** 固定端口：engine 写命令成功后向它上报。与 engine/src/bin.ts 的 BOARD_PORT 保持一致。 */
export const BOARD_PORT = 4173;

export interface StartBoardOptions {
  /** 前端静态资源根目录（绝对路径），需包含 index.html */
  staticRoot: string;
  /** 工作区根目录，默认为当前工作目录（与 engine 一致） */
  workspaceRoot?: string;
}

/** `kora-wf board` 入口：启动服务并打印访问地址；启动失败写 stderr 并设置 exitCode */
export async function startBoard({
  staticRoot,
  workspaceRoot = process.cwd(),
}: StartBoardOptions): Promise<void> {
  const workspace = createWorkspace(workspaceRoot);
  const app = createBoardApp({ workspace, bus: new EventBus(), staticRoot });

  const server = serve({ fetch: app.fetch, hostname: HOST, port: BOARD_PORT });
  try {
    // once 在 'error' 先于 'listening' 触发时会 reject，用来捕获端口占用等启动失败
    await once(server, "listening");
  } catch (error) {
    process.stderr.write(`${describeError(error)}\n`);
    process.exitCode = 1;
    return;
  }
  // styleText 会自动处理非 TTY / NO_COLOR / FORCE_COLOR
  const url = `http://${HOST}:${BOARD_PORT}`;
  process.stdout.write(
    `kora-wf board listening on ${styleText("cyan", url)}\n` +
      `workspace: ${workspace.root}\n`,
  );
  if (!existsSync(path.join(staticRoot, "index.html"))) {
    process.stderr.write(
      `${styleText("yellow", "warning")}: board frontend is not built (${staticRoot}); run \`npm --prefix board run build\` in the kora-wf repository\n`,
    );
  }
}

/** 端口占用换成可操作的提示，其余错误保留原始信息。 */
function describeError(error: unknown): string {
  if ((error as NodeJS.ErrnoException).code === "EADDRINUSE") {
    return `Port ${BOARD_PORT} is already in use; another kora-wf board may be running`;
  }
  return errorMessage(error);
}
