import type { Command } from "commander";
import { formatDiagnostic } from "@possicode/kora-wf-engine";
import { type LintResult, lintDefinition } from "../lint/definition.ts";

interface LintCommandOptions {
  skills?: string;
  target?: string;
  json?: boolean;
}

export function registerLintCommand(program: Command): void {
  program
    .command("lint")
    .description("只读校验工作流定义，不创建 run、不写入文件")
    .argument("<workflow>", "工作流 YAML 路径")
    .option("--skills <dir>", "草稿技能目录；技能存在性与文档契约都检查这里")
    .option("--target <dir>", "已安装技能的根目录（读取其中的 .agents/skills），默认当前目录")
    .option("--json", "输出 JSON")
    .action(async (workflow: string, options: LintCommandOptions) => {
      try {
        const result = await lintDefinition({
          workflowPath: workflow,
          ...(options.skills === undefined ? {} : { skillsDir: options.skills }),
          ...(options.target === undefined ? {} : { targetRoot: options.target }),
        });
        printResult(result, options.json === true);
        if (result.status === "failed") process.exitCode = 1;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (options.json === true) {
          process.stdout.write(
            `${JSON.stringify({ status: "failed", error: message }, null, 2)}\n`,
          );
        } else {
          process.stderr.write(`校验失败：${message}\n`);
        }
        process.exitCode = 1;
      }
    });
}

function printResult(result: LintResult, json: boolean): void {
  if (json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }

  const errors = result.problems.filter((problem) => problem.severity === "error").length;
  const warnings = result.problems.length - errors;
  const headline =
    result.status === "succeeded"
      ? `工作流有效：${result.workflow_id}`
      : `工作流无效：${result.workflow}`;

  process.stdout.write(
    [
      `${headline}（错误 ${errors}，警告 ${warnings}）`,
      ...result.problems.map(
        (problem) =>
          `  ${problem.severity === "error" ? "✖" : "⚠"} [${problem.code}]` +
          `${problem.node_id === undefined ? "" : ` node ${problem.node_id}`}` +
          ` ${formatDiagnostic(problem)}`,
      ),
    ].join("\n") + "\n",
  );
}
