import path from "node:path";
import type { Command } from "commander";
import { type InstallResult, installWorkflowAssets } from "../installer.js";

interface InstallCommandOptions {
  dryRun?: boolean;
  json?: boolean;
}

interface RegisterInstallCommandContext {
  sourceRoot: string;
}

export function registerInstallCommand(
  program: Command,
  { sourceRoot }: RegisterInstallCommandContext,
): void {
  program
    .command("install")
    .description("向已有项目增量安装或更新 workflow skills")
    .argument("[target]", "目标项目根目录，默认为当前目录")
    .option("--dry-run", "只输出变更计划，不修改文件")
    .option("--json", "输出机器可读 JSON")
    .action(async (target: string | undefined, options: InstallCommandOptions) => {
      const targetRoot = path.resolve(target ?? process.cwd());

      try {
        const result = await installWorkflowAssets({
          sourceRoot,
          targetRoot,
          ...(options.dryRun === undefined ? {} : { dryRun: options.dryRun }),
        });
        printResult(result, options.json === true);
        if (result.conflicts.length > 0) process.exitCode = 2;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (options.json === true) {
          process.stdout.write(
            `${JSON.stringify({ status: "failed", error: message }, null, 2)}\n`,
          );
        } else {
          process.stderr.write(`安装失败：${message}\n`);
        }
        process.exitCode = 1;
      }
    });
}

function printResult(result: InstallResult, json: boolean): void {
  if (json) {
    process.stdout.write(
      `${JSON.stringify(
        {
          status:
            result.conflicts.length > 0
              ? "completed_with_conflicts"
              : "succeeded",
          ...result,
        },
        null,
        2,
      )}\n`,
    );
    return;
  }

  const action = result.dryRun ? "将执行" : "已执行";
  process.stdout.write(
    [
      `${action}工作流资产增量安装`,
      `源目录：${result.sourceRoot}`,
      `目标目录：${result.targetRoot}`,
      `新增目录：${result.createdDirectories.length}`,
      `新增文件：${result.createdFiles.length}`,
      `覆盖文件：${result.updatedFiles.length}`,
      `冲突：${result.conflicts.length}`,
      result.dryRun ? "模式：dry-run，未写入文件" : "模式：实际写入",
    ].join("\n") + "\n",
  );
}
