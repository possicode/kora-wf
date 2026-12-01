import type { Command } from "commander";
import { runBoard } from "../board/run.js";

// commander 会为带默认值的选项填充字段，因此 action 收到的 port 一定存在
interface BoardCommandOptions {
  port: string;
}

interface RegisterBoardCommandContext {
  staticRoot: string;
}

const DEFAULT_PORT = 4173;

export function registerBoardCommand(
  program: Command,
  { staticRoot }: RegisterBoardCommandContext,
): void {
  program
    .command("board")
    .description("启动可视化工作流面板的 Web 服务（常驻进程，Ctrl+C 停止）")
    .option("--port <port>", "监听端口（1-65535）", String(DEFAULT_PORT))
    .action(async (options: BoardCommandOptions) => {
      await runBoard({ staticRoot, port: options.port });
    });
}
