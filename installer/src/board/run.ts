import { styleText } from "node:util";
import { startBoardServer } from "./server.js";

export interface RunBoardOptions {
  /** 前端静态资源根目录（绝对路径），需包含 index.html */
  staticRoot: string;
  /** 命令行传入的原始端口字符串 */
  port: string;
}

/** 只监听本机回环地址，不对局域网暴露 */
const HOST = "127.0.0.1";

/**
 * `kora-wf board` 的唯一入口：校验参数 → 启动服务 → 打印访问地址 → 等待 Ctrl+C / SIGTERM 后关闭。
 * 整个生命周期只有这一处 catch：失败时写 stderr 并设置 exitCode，不向上抛。
 */
export async function runBoard(options: RunBoardOptions): Promise<void> {
  try {
    const server = await startBoardServer({
      staticRoot: options.staticRoot,
      host: HOST,
      port: parsePort(options.port),
    });
    // styleText 会自动处理非 TTY / NO_COLOR / FORCE_COLOR，重定向到文件时不会带转义码
    process.stdout.write(`kora-wf board listening on ${styleText("cyan", server.url)}\n`);

    await waitForShutdownSignal();
    await server.close();
  } catch (error) {
    process.stderr.write(`${describeError(error, options.port)}\n`);
    process.exitCode = 1;
  }
}

/** 挂起直到收到 Ctrl+C 或 SIGTERM */
function waitForShutdownSignal(): Promise<void> {
  return new Promise((resolve) => {
    process.once("SIGINT", () => resolve());
    process.once("SIGTERM", () => resolve());
  });
}

function parsePort(value: string): number {
  const text = value.trim();
  if (!/^\d+$/.test(text)) throw new Error(`Invalid port: ${value} (expected an integer between 1 and 65535)`);
  const port = Number(text);
  if (port < 1 || port > 65535) throw new Error(`Invalid port: ${value} (expected an integer between 1 and 65535)`);
  return port;
}

function describeError(error: unknown, port: string): string {
  if ((error as NodeJS.ErrnoException).code === "EADDRINUSE") {
    return `Port ${port} is already in use, specify a different port with --port`;
  }
  return error instanceof Error ? error.message : String(error);
}
