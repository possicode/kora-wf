import { Command, CommanderError } from "commander";
import { advanceRun } from "../orchestration/commands/advance.ts";
import { answerRun } from "../orchestration/commands/answer.ts";
import { chooseWorkflow } from "../orchestration/commands/choose.ts";
import { continueRun } from "../orchestration/commands/continue.ts";
import { lintWorkflow } from "../orchestration/commands/lint.ts";
import { retryRun } from "../orchestration/commands/retry.ts";
import { startRun } from "../orchestration/commands/start.ts";
import { type EngineEnv, type EngineResult, reportStatuses } from "../protocol/commands.ts";
import { EngineError, ErrorCode, toErrorResult } from "../protocol/errors.ts";
import { notifyBoard } from "./notify.ts";
import { optionalText, parseAnswer, parseNodeReport, parseParams } from "./parse.ts";

/**
 * CLI 边界：解析命令行 → 调用 engine → 把结果或错误打印成一个 JSON 对象。
 * 成功返回 0；命令错误返回 1，输出 { error: { code, message } }。
 * 写命令成功后通知工作流面板，通知失败不影响输出与退出码。
 */
export async function main(args: readonly string[], env: EngineEnv): Promise<number> {
  const program = buildProgram(env, async (command, { changesRun }) => {
    const result = await command;
    printJson(result);
    if (changesRun && "run_id" in result) await notifyBoard(env.workspaceRoot, result.run_id);
  });

  try {
    await program.parseAsync([...args], { from: "user" });
    return 0;
  } catch (error) {
    if (error instanceof CommanderError) {
      if (error.exitCode === 0) return 0;
      printJson(toErrorResult(new EngineError(ErrorCode.INVALID_INPUT, error.message)));
      return 1;
    }
    printJson(toErrorResult(error));
    return 1;
  }
}

interface AdvanceFlags {
  ticket?: string;
  status: string;
  branch?: string;
  question?: string;
  error?: string;
}

interface RunOptions {
  /** 写命令：成功后通知工作流面板 run 已变化。 */
  changesRun: boolean;
}

const READ: RunOptions = { changesRun: false };
const WRITE: RunOptions = { changesRun: true };

function buildProgram(
  env: EngineEnv,
  run: (command: Promise<EngineResult>, options: RunOptions) => Promise<void>,
): Command {
  const program = new Command()
    .name("kora-wf")
    .description("节点由 agent 执行；engine 负责调度、run 状态与产物校验")
    .exitOverride()
    .configureOutput({ writeErr: () => undefined });

  // 宽松原则：所有命令忽略未知选项和多余参数。
  const command = (name: string): Command =>
    program.command(name).allowUnknownOption().allowExcessArguments();

  command("choose")
    .description("列出可用工作流")
    .action(() => run(chooseWorkflow(env), READ));

  command("start")
    .description("开一个新 run，返回入口节点")
    .argument("<workflow>", "工作流名称")
    .option("--param <key=value>", "覆盖参数默认值，可重复", collect, [])
    .action((workflow: string, options: { param: string[] }) =>
      run(startRun(env, { workflow, params: parseParams(options.param) }), WRITE),
    );

  command("continue")
    .description("返回 run 的当前状态：执行中的节点、等待中的问题或终态结果")
    .argument("<run-id>")
    .action((runId: string) => run(continueRun(env, { runId }), READ));

  command("advance")
    .description("提交当前节点结果并推进")
    .argument("<run-id>")
    .option("--ticket <ticket>", "最近一次 execute_node 返回的 ticket")
    .requiredOption("--status <status>", `节点结果：${reportStatuses.join(" | ")}`)
    .option("--branch <key>", "分支节点完成时选择的分支键")
    .option("--question <text>", "status 为 waiting 时的问题")
    .option("--error <text>", "status 为 failed 时的原因")
    .action((runId: string, options: AdvanceFlags) =>
      run(
        advanceRun(env, {
          runId,
          ticket: optionalText(options.ticket),
          report: parseNodeReport(options),
        }),
        WRITE,
      ),
    );

  command("answer")
    .description("提交用户对等待中问题的回答，返回继续执行的节点")
    .argument("<run-id>")
    .option("--ticket <ticket>", "最近一次 request_input 返回的 ticket")
    .requiredOption("--text <answer>", "用户的回答")
    .action((runId: string, options: { ticket?: string; text: string }) =>
      run(
        answerRun(env, {
          runId,
          ticket: optionalText(options.ticket),
          answer: parseAnswer(options.text),
        }),
        WRITE,
      ),
    );

  command("retry")
    .description("从指定节点重试：回到它最近一次执行之前重新执行")
    .argument("<run-id>")
    .requiredOption("--node <id>", "要重试的节点 id")
    .action((runId: string, options: { node: string }) =>
      run(retryRun(env, { runId, node: options.node }), WRITE),
    );

  command("lint")
    .description("只读校验工作流定义，返回 lint 结果")
    .argument("<workflow>", "工作流 YAML 路径")
    .option("--skills <dir>", "额外检查草稿技能目录")
    .action((workflowPath: string, options: { skills?: string }) =>
      run(
        lintWorkflow(env, {
          workflowPath,
          ...(options.skills === undefined ? {} : { skillsDir: options.skills }),
        }),
        READ,
      ),
    );

  return program;
}

function collect(value: string, previous: string[]): string[] {
  return [...previous, value];
}

function printJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}
