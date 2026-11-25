import { Command, CommanderError } from "commander";
import {
  advanceRun,
  chooseWorkflow,
  continueRun,
  retryRun,
  startRun,
} from "./engine.js";
import { nodeReportStatuses } from "./types.js";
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
    .option("--param <key=value>", "覆盖工作流参数默认值，可重复", collect, [])
    .allowExcessArguments(false)
    .action(async (workflowName: string, startOptions: { param: string[] }) => {
      exitCode = emit(
        await startRun({
          workspaceRoot,
          skillRoot,
          workflowName,
          params: parseParams(startOptions.param),
        }),
      );
    });

  program
    .command("advance")
    .description("提交当前节点结果并推进 run，返回下一个待执行节点")
    .argument("<run-id>", "run id，例如：20261108-135734Z-webapp-37b077")
    .option("--status <status>", `节点结果：${nodeReportStatuses.join(" | ")}`)
    .option("--error <text>", "status 为 failed 时的失败原因")
    .option("--question <text>", "status 为 waiting 时的问题")
    .option("--branch <key>", "status 为 completed 且节点声明 branch 时选择的分支键")
    .option("--node <id>", "当前节点 id，必须与最近一次返回的一致")
    .option("--revision <n>", "当前轮次，来自最近一次 execute_node 或 request_input")
    .action(
      async (
        runId: string,
        advanceOptions: {
          status?: string;
          error?: string;
          question?: string;
          branch?: string;
          node?: string;
          revision?: string;
        },
      ) => {
        if (!advanceOptions.status) {
          throw new Error("Missing required option: --status");
        }
        exitCode = emit(
          await advanceRun({
            workspaceRoot,
            skillRoot,
            runId,
            status: advanceOptions.status,
            error: advanceOptions.error,
            question: advanceOptions.question,
            branch: advanceOptions.branch,
            node: advanceOptions.node,
            revision: parseRevision(advanceOptions.revision),
          }),
        );
      },
    );

  program
    .command("continue")
    .description("接着推进 run：重放等待中的问题，或继续未完成的节点")
    .argument("<run-id>", "run id，例如：20261108-135734Z-webapp-37b077")
    .action(async (runId: string) => {
      exitCode = emit(await continueRun({ workspaceRoot, skillRoot, runId }));
    });

  program
    .command("retry")
    .description("从指定节点重试，并清除该节点及全部下游节点的产物")
    .argument("<run-id>", "run id，例如：20261108-135734Z-webapp-37b077")
    .requiredOption("--node <id>", "要重试的节点 id")
    .action(async (runId: string, retryOptions: { node: string }) => {
      exitCode = emit(
        await retryRun({
          workspaceRoot,
          skillRoot,
          runId,
          node: retryOptions.node,
        }),
      );
    });

  try {
    await program.parseAsync(args, { from: "user" });
  } catch (error) {
    if (error instanceof CommanderError && error.code === "commander.helpDisplayed") {
      return 0;
    }
    printJson({
      error: error instanceof Error ? error.message : String(error),
    });
    return 1;
  }

  return exitCode;
}

function emit(result: EngineResult): number {
  printJson(result);
  return result.action === "report_failure" ? 1 : 0;
}

export function printJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function collect(value: string, previous: string[]): string[] {
  return [...previous, value];
}

function parseParams(tokens: string[]): Record<string, unknown> {
  const params = new Map<string, string>();
  for (const token of tokens) {
    const separator = token.indexOf("=");
    if (separator <= 0) {
      throw new Error(`Invalid parameter "${token}"; use key=value`);
    }
    const key = token.slice(0, separator);
    if (params.has(key)) {
      throw new Error(`Duplicate parameter: ${key}`);
    }
    params.set(key, token.slice(separator + 1));
  }
  return Object.fromEntries(params);
}

function parseRevision(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const revision = Number(value);
  if (!Number.isInteger(revision) || revision < 0) {
    throw new Error(`Invalid revision "${value}"; use a non-negative integer`);
  }
  return revision;
}
