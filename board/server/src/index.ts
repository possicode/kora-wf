import { existsSync } from "node:fs";
import { once } from "node:events";
import path from "node:path";
import { styleText } from "node:util";
import { serve } from "@hono/node-server";
import { BOARD_HOST, BOARD_PORT } from "@possicode/kora-wf-board-contract";
import { errorMessage } from "./errors.ts";
import { createBoardApp } from "./transport/app.ts";
import { EventBus } from "./transport/event-bus.ts";
import { createWorkspace } from "./workspace.ts";

export { BOARD_PORT };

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

  const server = serve({ fetch: app.fetch, hostname: BOARD_HOST, port: BOARD_PORT });
  try {
    // once 在 'error' 先于 'listening' 触发时会 reject，用来捕获端口占用等启动失败
    await once(server, "listening");
  } catch (error) {
    process.stderr.write(`${describeError(error)}\n`);
    process.exitCode = 1;
    return;
  }
  // styleText 会自动处理非 TTY / NO_COLOR / FORCE_COLOR
  const url = `http://${BOARD_HOST}:${BOARD_PORT}`;
  process.stdout.write(
    `kora-wf board listening on ${styleText("cyan", url)}\n` +
      `workspace: ${workspace.root}\n`,
  );
  if (!existsSync(path.join(staticRoot, "index.html"))) {
    process.stderr.write(
      `${styleText("yellow", "warning")}: board frontend is not built (${staticRoot}); run \`pnpm --filter @possicode/kora-wf-board-web run build\` in the kora-wf repository\n`,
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
