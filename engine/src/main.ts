import { Command, CommanderError } from "commander";
import { advanceRun, chooseWorkflow, continueRun, startRun } from "./engine.js";
import type { EngineResult } from "./types.js";

interface MainOptions {
  workspaceRoot: string;
  skillRoot: string;
}

export async function main(
  args: string[],
  options: MainOptions,
): Promise<number> {
  const { workspaceRoot, skillRoot } = options;
  let exitCode = 0;
  const program = new Command();

  program
    .name("workflow")
    .description("节点由 agent 执行，engine 负责节点顺序、run 状态和产物校验")
    .showHelpAfterError()
    .exitOverride();

  program
    .command("choose")
    .description("列出工作流清单，供 agent 让用户选择后开新 run")
    .action(async () => {
      exitCode = emit(await chooseWorkflow(skillRoot));
    });

  program
    .command("start")
    .description("开一个新的 run，返回第一个待执行节点")
    .argument("<workflow>", "工作流名称，例如：webapp")
    .argument("[params...]", "工作流参数，使用 key=value 形式")
    .action(async (workflowName: string, parameterTokens: string[]) => {
      exitCode = emit(
        await startRun({
          workspaceRoot,
          skillRoot,
          workflowName,
          parameterTokens,
        }),
      );
    });

  program
    .command("advance")
    .description("提交当前节点结果并推进 run，返回下一个待执行节点")
    .argument("<run-id>", "run id，例如：20261108-135734Z-webapp-37b077")
    .action(async (runId: string) => {
      exitCode = emit(await advanceRun({ workspaceRoot, skillRoot, runId }));
    });

  program
    .command("continue")
    .description("接着推进 run：重跑当前节点或失败节点，并作废其下游产物")
    .argument("<run-id>", "run id，例如：20261108-135734Z-webapp-37b077")
    .action(async (runId: string) => {
      exitCode = emit(await continueRun({ workspaceRoot, skillRoot, runId }));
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
