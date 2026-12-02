import type { Command } from "commander";
import { DEFAULT_PORT, parsePort, startBoard } from "../board/index.js";

interface BoardCommandOptions {
  port: number;
}

interface RegisterBoardCommandContext {
  staticRoot: string;
}

export function registerBoardCommand(
  program: Command,
  { staticRoot }: RegisterBoardCommandContext,
): void {
  program
    .command("board")
    .description("启动工作流面板服务（Ctrl+C 停止）")
    .option("--port <port>", "监听端口（1-65535）", parsePort, DEFAULT_PORT)
    .action((options: BoardCommandOptions) =>
      startBoard({ staticRoot, port: options.port }),
    );
}
