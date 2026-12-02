import { once } from "node:events";
import { styleText } from "node:util";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { InvalidArgumentError } from "commander";
import { Hono } from "hono";

/** 只监听本机回环地址，不对局域网暴露 */
const HOST = "127.0.0.1";
export const DEFAULT_PORT = 4173;

export interface StartBoardOptions {
  /** 前端静态资源根目录（绝对路径），需包含 index.html */
  staticRoot: string;
  port: number;
}

/** `kora-wf board` 入口：启动服务并打印访问地址；启动失败写 stderr 并设置 exitCode */
export async function startBoard({
  staticRoot,
  port,
}: StartBoardOptions): Promise<void> {
  // 路由在此追加；静态资源放最后兜底，目录回退到 index.html
  const app = new Hono();
  app.use("*", serveStatic({ root: staticRoot }));

  const server = serve({ fetch: app.fetch, hostname: HOST, port });
  try {
    // once 在 'error' 先于 'listening' 触发时会 reject，用来捕获端口占用等启动失败
    await once(server, "listening");
  } catch (error) {
    process.stderr.write(`${describeError(error, port)}\n`);
    process.exitCode = 1;
    return;
  }
  // styleText 会自动处理非 TTY / NO_COLOR / FORCE_COLOR
  const url = `http://${HOST}:${port}`;
  process.stdout.write(
    `kora-wf board listening on ${styleText("cyan", url)}\n`,
  );
}

/** commander 参数解析器：非法端口抛 InvalidArgumentError，由 commander 统一报错退出 */
export function parsePort(value: string): number {
  const text = value.trim();
  const port = Number(text);
  if (!/^\d+$/.test(text) || port < 1 || port > 65535) {
    throw new InvalidArgumentError("expected an integer between 1 and 65535");
  }
  return port;
}

function describeError(error: unknown, port: number): string {
  if ((error as NodeJS.ErrnoException).code === "EADDRINUSE") {
    return `Port ${port} is already in use, specify a different port with --port`;
  }
  return error instanceof Error ? error.message : String(error);
}
