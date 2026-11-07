import { Command, CommanderError } from "commander";
import { planWorkflow, runWorkflow } from "./engine.js";

export async function main(args: string[], cwd = process.cwd()): Promise<number> {
  let exitCode = 0;
  const program = new Command();

  program
    .name("workflow")
    .description("运行仓库工作流")
    .argument("<workflow>", "工作流名称，例如：webapp")
    .argument("[params...]", "工作流参数，使用 key=value 形式")
    .option("--run <run-id>", "内部参数：继续已有 run")
    .option("--reply-file <path>", "内部参数：读取暂停节点的用户回答")
    .option("--dry-run", "只输出执行计划，不调用 Codex")
    .showHelpAfterError()
    .exitOverride()
    .action(
      async (
        workflowName: string,
        parameterTokens: string[],
        options: { run?: string; replyFile?: string; dryRun?: boolean },
      ) => {
        if (options.dryRun) {
          const plan = await planWorkflow(cwd, workflowName, parameterTokens);
          printJson({ status: "planned", ...plan });
          return;
        }

        const result = await runWorkflow({
          projectRoot: cwd,
          workflowName,
          parameterTokens,
          ...(options.run ? { runId: options.run } : {}),
          ...(options.replyFile ? { replyFile: options.replyFile } : {}),
        });
        printJson(result);
        if (result.status === "failed") exitCode = 1;
      },
    );

  try {
    await program.parseAsync(args, { from: "user" });
  } catch (error) {
    if (error instanceof CommanderError && error.code === "commander.helpDisplayed") {
      return 0;
    }
    printJson({
      status: "failed",
      error: error instanceof Error ? error.message : String(error),
    });
    return 1;
  }

  return exitCode;
}

export function printJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}
