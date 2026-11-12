import { createInterface } from "node:readline/promises";
import type { Command } from "commander";
import { type InstallResult, installWorkflowAssets } from "../installer.js";
import {
  type InstallScope,
  parseInstallScope,
  resolveTargetRoot,
} from "../scope.js";

interface InstallCommandOptions {
  scope?: string;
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
    .description("向当前项目或用户根目录增量安装或更新 workflow skills")
    .option(
      "--scope <scope>",
      "安装级别：project（当前命令目录）或 user（用户根目录）",
    )
    .option("--dry-run", "只输出变更计划，不修改文件")
    .option("--json", "输出机器可读 JSON")
    .action(async (options: InstallCommandOptions) => {
      try {
        const scope = await resolveInstallScope(options);
        const targetRoot = resolveTargetRoot({ scope });
        const result = await installWorkflowAssets({
          sourceRoot,
          targetRoot,
          ...(options.dryRun === undefined ? {} : { dryRun: options.dryRun }),
        });
        printResult(result, { json: options.json === true, scope });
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

async function resolveInstallScope(
  options: InstallCommandOptions,
): Promise<InstallScope> {
  if (options.scope !== undefined) return parseInstallScope(options.scope);

  // 非交互调用无法询问时默认安装到当前项目，便于脚本和 CI 使用。
  if (options.json === true || !canPrompt()) return "project";

  return promptInstallScope();
}

function canPrompt(): boolean {
  return process.stdin.isTTY === true && process.stdout.isTTY === true;
}

async function promptInstallScope(): Promise<InstallScope> {
  const readline = createInterface({
    input: process.stdin,
    output: process.stderr,
  });

  try {
    const answer = await readline.question(
      [
        "请选择 workflow skills 的安装级别：",
        `  1) project  当前命令目录：${process.cwd()}`,
        "  2) user     用户根目录",
        "输入序号或名称（默认 1）：",
      ].join("\n") + " ",
    );
    return interpretScopeAnswer(answer);
  } catch (error) {
    if (isAbortError(error)) {
      throw new Error("已取消安装：未选择安装级别");
    }
    throw error;
  } finally {
    readline.close();
  }
}

function interpretScopeAnswer(answer: string): InstallScope {
  const normalized = answer.trim().toLowerCase();

  if (normalized === "" || normalized === "1" || normalized === "p") {
    return "project";
  }
  if (normalized === "2" || normalized === "u") return "user";

  return parseInstallScope(normalized);
}

function isAbortError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === "AbortError" || /Ctrl\+D|aborted/i.test(error.message))
  );
}

function printResult(
  result: InstallResult,
  { json, scope }: { json: boolean; scope: InstallScope },
): void {
  if (json) {
    process.stdout.write(
      `${JSON.stringify(
        {
          status:
            result.conflicts.length > 0
              ? "completed_with_conflicts"
              : "succeeded",
          scope,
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
      `安装级别：${scope}${scope === "user" ? "（用户根目录）" : "（当前命令目录）"}`,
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
