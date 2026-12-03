import type { Command } from "commander";
import { BOARD_PORT, startBoard } from "@possicode/kora-wf-board-server";

interface RegisterBoardCommandContext {
  staticRoot: string;
}

export function registerBoardCommand(
  program: Command,
  { staticRoot }: RegisterBoardCommandContext,
): void {
  program
    .command("board")
    .description(
      `在当前工作目录启动工作流面板服务（固定端口 ${BOARD_PORT}，Ctrl+C 停止）`,
    )
    .action(() => startBoard({ staticRoot }));
}
