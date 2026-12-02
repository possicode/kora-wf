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
    .description("安装或更新 workflow skills")
    .option("--scope <scope>", "安装级别：project 或 user")
    .option("--dry-run", "只输出计划，不写入文件")
    .option("--json", "输出 JSON")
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
        "选择安装级别：",
        `  1) project  ${process.cwd()}`,
        "  2) user     用户根目录",
        "输入序号或名称（默认 1）：",
      ].join("\n") + " ",
    );
    return interpretScopeAnswer(answer);
  } catch (error) {
    if (isAbortError(error)) {
      throw new Error("已取消：未选择安装级别");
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

  process.stdout.write(
    [
      result.dryRun ? "dry-run，未写入文件" : "安装完成",
      `  级别：${scope}`,
      `  源：${result.sourceRoot}`,
      `  目标：${result.targetRoot}`,
      `  新增：${result.createdDirectories.length} 个目录，${result.createdFiles.length} 个文件`,
      `  覆盖：${result.updatedFiles.length} 个文件`,
      `  冲突：${result.conflicts.length}`,
    ].join("\n") + "\n",
  );
}
