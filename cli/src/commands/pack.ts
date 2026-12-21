import type { Command } from "commander";
import { type PackResult, packBundle } from "../bundle/pack.ts";

interface PackCommandOptions {
  output?: string;
  force?: boolean;
  json?: boolean;
}

export function registerPackCommand(program: Command): void {
  program
    .command("pack")
    .description("把 bundle 目录打包成 zip，不写入安装目录")
    .argument("<bundle>", "bundle 目录：包含 workflow.yaml 与 skills/")
    .option("--output <zip>", "输出 zip 路径，必须以 .zip 结尾；默认当前目录的 <workflow id>.zip")
    .option("--force", "覆盖已存在的输出文件")
    .option("--json", "输出 JSON")
    .action(async (bundle: string, options: PackCommandOptions) => {
      try {
        const result = await packBundle({
          bundleRoot: bundle,
          ...(options.output === undefined ? {} : { output: options.output }),
          ...(options.force === undefined ? {} : { force: options.force }),
        });
        printResult(result, options.json === true);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (options.json === true) {
          process.stdout.write(
            `${JSON.stringify({ status: "failed", error: message }, null, 2)}\n`,
          );
        } else {
          process.stderr.write(`打包失败：${message}\n`);
        }
        process.exitCode = 1;
      }
    });
}

function printResult(result: PackResult, json: boolean): void {
  if (json) {
    process.stdout.write(
      `${JSON.stringify(
        {
          status: "succeeded",
          bundle: result.bundleRoot,
          output: result.output,
          workflow_id: result.workflowId,
          skills: result.skills,
          external_skills: result.externalSkills,
          files: result.files,
          bytes: result.bytes,
        },
        null,
        2,
      )}\n`,
    );
    return;
  }

  process.stdout.write(
    [
      "打包完成",
      `  源：${result.bundleRoot}`,
      `  输出：${result.output}`,
      `  workflow：${result.workflowId}`,
      `  技能：${result.skills.length === 0 ? "无" : result.skills.join("、")}`,
      `  外部技能：${result.externalSkills.length === 0 ? "无" : result.externalSkills.join("、")}`,
      `  文件：${result.files.length} 个，${result.bytes} 字节`,
    ].join("\n") + "\n",
  );
}
