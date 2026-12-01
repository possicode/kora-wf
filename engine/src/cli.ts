import { Command, CommanderError } from "commander";
import {
  advanceRun,
  chooseWorkflow,
  continueRun,
  retryRun,
  startRun,
} from "./core/commands.js";
import { type JsonObject, NodeStatus } from "./domain.js";
import {
  type EngineEnv,
  type EngineResult,
  type NodeReport,
  nodeReportStatuses,
} from "./protocol.js";

/**
 * CLI 边界：把命令行字符串解析成 protocol.ts 中的输入，调用引擎，再把结果打印成 JSON。
 * `--param` 的值保持原字符串，由 workflow/params.ts 按参数声明的类型解析。
 */
export async function main(args: string[], env: EngineEnv): Promise<number> {
  const run = async (command: Promise<EngineResult>): Promise<void> => {
    printJson(await command);
  };

  const program = new Command()
    .name("workflow")
    .description("节点由 agent 执行，engine 负责节点顺序、run 状态和产物校验")
    .showHelpAfterError()
    .exitOverride();

  program
    .command("choose")
    .description("列出工作流清单，供 agent 让用户选择后开新 run")
    .allowUnknownOption()
    .allowExcessArguments()
    .action(() => run(chooseWorkflow(env)));

  program
    .command("start")
    .description("开一个新的 run，返回第一个待执行节点")
    .argument("<workflow>", "工作流名称，例如：webapp")
    .option("--param <key=value>", "覆盖工作流参数默认值，可重复", collect, [])
    .allowUnknownOption()
    .allowExcessArguments()
    .action((workflow: string, options: { param: string[] }) =>
      run(startRun(env, { workflow, params: parseParams(options.param) })),
    );

  program
    .command("advance")
    .description("提交当前节点结果并推进 run，返回下一个待执行节点")
    .argument("<run-id>", "run id，例如：20261108-135734Z-webapp-37b077")
    .requiredOption(
      "--status <status>",
      `节点结果：${nodeReportStatuses.join(" | ")}`,
    )
    .option("--error <text>", "status 为 failed 时的失败原因")
    .option("--question <text>", "status 为 waiting 时的问题")
    .option(
      "--branch <key>",
      "status 为 completed 且节点声明 branch 时选择的分支键",
    )
    .option("--node <id>", "当前节点 id，必须与最近一次返回的一致")
    .option(
      "--revision <n>",
      "当前轮次，来自最近一次 execute_node 或 request_input",
    )
    .allowUnknownOption()
    .allowExcessArguments()
    .action((runId: string, options: AdvanceFlags) =>
      run(
        advanceRun(env, {
          runId,
          ...(options.node !== undefined ? { node: options.node } : {}),
          ...(options.revision !== undefined
            ? { revision: parseRevision(options.revision) }
            : {}),
          report: parseNodeReport(options),
        }),
      ),
    );

  program
    .command("continue")
    .description("接着推进 run：重放等待中的问题，或继续未完成的节点")
    .argument("<run-id>", "run id，例如：20261108-135734Z-webapp-37b077")
    .allowUnknownOption()
    .allowExcessArguments()
    .action((runId: string) => run(continueRun(env, { runId })));

  program
    .command("retry")
    .description("从指定节点重试，并清除该节点及全部下游节点的产物")
    .argument("<run-id>", "run id，例如：20261108-135734Z-webapp-37b077")
    .requiredOption("--node <id>", "要重试的节点 id")
    .allowUnknownOption()
    .allowExcessArguments()
    .action((runId: string, options: { node: string }) =>
      run(retryRun(env, { runId, node: options.node })),
    );

  try {
    await program.parseAsync(args, { from: "user" });
  } catch (error) {
    if (error instanceof CommanderError && error.exitCode === 0) {
      return 0;
    }
    printJson({
      error: error instanceof Error ? error.message : String(error),
    });
    return 1;
  }
  return 0;
}

interface AdvanceFlags {
  status: string;
  error?: string;
  question?: string;
  branch?: string;
  node?: string;
  revision?: string;
}

export function printJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function collect(value: string, previous: string[]): string[] {
  return [...previous, value];
}

function parseParams(tokens: string[]): JsonObject {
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

function parseRevision(value: string): number {
  const revision = Number(value);
  if (!Number.isInteger(revision) || revision < 0) {
    throw new Error(`Invalid revision "${value}"; use a non-negative integer`);
  }
  return revision;
}

/** CLI 收到的原始上报字段，尚未校验。 */
export interface RawNodeReport {
  status?: string | undefined;
  branch?: string | undefined;
  question?: string | undefined;
  error?: string | undefined;
}

/**
 * 把原始字段解析成 NodeReport：按状态分别取值，每种状态只校验自己需要的字段，
 * 其余字段传了也不读。分支键是否属于当前节点由引擎在拿到节点定义后再校验。
 */
export function parseNodeReport(raw: RawNodeReport): NodeReport {
  switch (raw.status) {
    case NodeStatus.COMPLETED: {
      const branch = optionalText(raw.branch);
      return branch
        ? { status: NodeStatus.COMPLETED, branch }
        : { status: NodeStatus.COMPLETED };
    }
    case NodeStatus.WAITING: {
      const question = optionalText(raw.question);
      if (!question) {
        throw new Error(
          `Cannot report "${NodeStatus.WAITING}" without a question`,
        );
      }
      return { status: NodeStatus.WAITING, question };
    }
    case NodeStatus.FAILED: {
      const error = optionalText(raw.error);
      if (!error) {
        throw new Error(
          `Cannot report "${NodeStatus.FAILED}" without an error`,
        );
      }
      return { status: NodeStatus.FAILED, error };
    }
    default:
      throw new Error(
        `Invalid report status "${raw.status ?? ""}"; use one of ${nodeReportStatuses.join(", ")}`,
      );
  }
}

/** 去掉首尾空白；空串视为未传。 */
function optionalText(value: string | undefined): string | undefined {
  const text = value?.trim();
  return text ? text : undefined;
}
