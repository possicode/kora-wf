import { Command, CommanderError } from "commander";
import { advanceRun, resumeRun, startRun } from "./engine.js";
import type { EngineResult } from "./types.js";

export async function main(args: string[], cwd = process.cwd()): Promise<number> {
  let exitCode = 0;
  const program = new Command();

  program
    .name("workflow")
    .description("节点由 agent 执行，engine 负责节点顺序、run 状态和产物校验")
    .showHelpAfterError()
    .exitOverride();

  program
    .command("start")
    .description("开一个新的 run，返回第一个待执行节点")
    .argument("<workflow>", "工作流名称，例如：webapp")
    .argument("[params...]", "工作流参数，使用 key=value 形式")
    .action(async (workflowName: string, parameterTokens: string[]) => {
      exitCode = emit(
        await startRun({ projectRoot: cwd, workflowName, parameterTokens }),
      );
    });

  program
    .command("advance")
    .description("提交当前节点结果并推进 run，返回下一个待执行节点")
    .argument("<run-id>", "run id，例如：20261108-135734Z-webapp-37b077")
    .action(async (runId: string) => {
      exitCode = emit(await advanceRun({ projectRoot: cwd, runId }));
    });

  program
    .command("resume")
    .description("取回当前待执行节点，用于恢复、崩溃重试或重新读取上下文")
    .argument("<run-id>", "run id，例如：20261108-135734Z-webapp-37b077")
    .action(async (runId: string) => {
      exitCode = emit(await resumeRun({ projectRoot: cwd, runId }));
    });

  try {
    await program.parseAsync(args, { from: "user" });
  } catch (error) {
    if (error instanceof CommanderError && error.code === "commander.helpDisplayed") {
      return 0;
    }
    printJson({
      status: "error",
      error: error instanceof Error ? error.message : String(error),
    });
    return 1;
  }

  return exitCode;
}

function emit(result: EngineResult): number {
  printJson(result);
  return result.status === "failed" ? 1 : 0;
}

export function printJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}
