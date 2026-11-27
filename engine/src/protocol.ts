import type { NodeOutputs, WorkflowSummary } from "./workflow/schema.js";
import type { JsonObject } from "./workflow/values.js";
import type { ArtifactOutputs } from "./state/schema.js";

/**
 * Agent ↔ Engine 协议：每个命令收什么、回什么，全部定义在这一个文件里。
 *
 * | 命令      | 输入            | 输出                                     |
 * | --------- | --------------- | ---------------------------------------- |
 * | choose    | —               | ChooseWorkflow                           |
 * | start     | StartInput      | DispatchResult                           |
 * | continue  | ContinueInput   | RunProgress                              |
 * | advance   | AdvanceInput    | RunProgress                              |
 * | retry     | RetryInput      | DispatchResult                           |
 *
 * 节点技能看到的输入是 context.yaml（NodeContext），交回的是 NodeReport。
 */

// ─── 运行环境 ────────────────────────────────────────────────────────────────

/** 每个命令都需要、但不属于命令业务输入的环境信息。 */
export interface EngineEnv {
  /** agent 所在工作区，原样写进 context.yaml 的 workspace_root。 */
  workspaceRoot: string;
  /** kora-wf 技能根目录，从这里查找 workflows/ 和同级的节点技能。 */
  skillRoot: string;
}

// ─── 命令输入 ────────────────────────────────────────────────────────────────

export interface StartInput {
  /** 工作流名称，对应 workflows/<name>.yaml。 */
  workflow: string;
  /** 覆盖工作流参数默认值。 */
  params?: JsonObject;
}

export interface ContinueInput {
  runId: string;
}

export interface RetryInput {
  runId: string;
  /** 从这个节点开始重跑，它和全部下游节点的状态、产物都会被清除。 */
  node: string;
}

export interface AdvanceInput {
  runId: string;
  /**
   * 回执：必须与最近一次 execute_node / request_input 返回的 node_id、revision 一致，
   * 用于拒绝过期上报。run 已到终态时可以不带，直接返回结论。
   */
  node?: string;
  revision?: number;
  report: NodeReport;
}

// ─── 产物 ───────────────────────────────────────────────────────────────────

/** 节点产物类型，工作流 YAML 声明、context.yaml 下发、run.json 记录共用。 */
export enum ArtifactType {
  FILE = "file",
  DIRECTORY = "directory",
}

// ─── 节点上报 ────────────────────────────────────────────────────────────────

/** 节点生命周期状态，持久化在 run.json 中。 */
export enum NodeStatus {
  PENDING = "pending",
  RUNNING = "running",
  WAITING = "waiting",
  COMPLETED = "completed",
  FAILED = "failed",
  SKIPPED = "skipped",
}

/** Agent 通过 advance 提交的节点结果状态。 */
export const nodeReportStatuses = [
  NodeStatus.COMPLETED,
  NodeStatus.WAITING,
  NodeStatus.FAILED,
] as const;

/** 节点结果：每种状态只携带它需要的字段。 */
export type NodeReport =
  | { status: NodeStatus.COMPLETED; branch?: string }
  | { status: NodeStatus.WAITING; question: string }
  | { status: NodeStatus.FAILED; error: string };

/** CLI 收到的原始上报字段，尚未校验。 */
export interface RawNodeReport {
  status?: string | undefined;
  branch?: string | undefined;
  question?: string | undefined;
  error?: string | undefined;
}

/**
 * 把原始字段解析成 NodeReport，只做与工作流无关的校验；
 * 分支键是否属于当前节点由引擎在拿到节点定义后再校验。
 */
export function parseNodeReport(raw: RawNodeReport): NodeReport {
  const { status } = raw;
  if (!isReportStatus(status)) {
    throw new Error(
      `Invalid report status "${status ?? ""}"; use one of ${nodeReportStatuses.join(", ")}`,
    );
  }

  if (status === NodeStatus.COMPLETED) {
    const branch = raw.branch?.trim();
    return branch ? { status, branch } : { status };
  }

  if (raw.branch !== undefined) {
    throw new Error(
      `Only "${NodeStatus.COMPLETED}" reports may select a branch; cannot report a branch with status "${status}"`,
    );
  }

  if (status === NodeStatus.WAITING) {
    const question = raw.question?.trim() ?? "";
    if (question === "")
      throw new Error(`Cannot report "${NodeStatus.WAITING}" without a question`);
    return { status, question };
  }

  const error = raw.error ?? "";
  if (error.trim() === "")
    throw new Error(`Cannot report "${NodeStatus.FAILED}" without an error`);
  return { status, error };
}

function isReportStatus(
  value: string | undefined,
): value is NodeReport["status"] {
  return (nodeReportStatuses as readonly (string | undefined)[]).includes(
    value,
  );
}

// ─── 节点上下文（context.yaml） ─────────────────────────────────────────────

/** 写入 context.yaml 的节点执行上下文，是 Engine 与节点技能之间的输入协议。 */
export interface NodeContext {
  run_id: string;
  workflow: string;
  workflow_description?: string;
  node: { id: string; name?: string; skill: string };
  workspace_root: string;
  output_directory: string;
  /** 已解析的输入：模板引用被替换为参数值或上游产物的绝对路径。 */
  inputs: JsonObject;
  /** 节点必须在 output_directory 下产出的文件 / 目录。 */
  outputs: NodeOutputs;
  /** 分支节点可选的分支键；非分支节点为空。 */
  branches: string[];
}

// ─── 命令输出 ────────────────────────────────────────────────────────────────

/** 交给 agent 去执行或追问一个节点所需的全部信息。 */
export interface NodeHandoff {
  run_id: string;
  node_id: string;
  skill: string;
  /** 本次交接的轮次，advance 时原样带回。 */
  revision: number;
  context_path: string;
  output_directory: string;
}

/** Engine 动作枚举，agent 根据 action 决定下一步操作。 */
export enum EngineAction {
  CHOOSE_WORKFLOW = "choose_workflow",
  EXECUTE_NODE = "execute_node",
  REQUEST_INPUT = "request_input",
  REPORT_SUCCESS = "report_success",
  REPORT_FAILURE = "report_failure",
}

/** 列出可用工作流，供 agent 让用户挑选。 */
export interface ChooseWorkflow {
  action: EngineAction.CHOOSE_WORKFLOW;
  workflows: WorkflowSummary[];
}

/** 请 agent 执行一个节点。 */
export interface ExecuteNode extends NodeHandoff {
  action: EngineAction.EXECUTE_NODE;
}

/** 节点在等待用户回答。 */
export interface RequestInput extends NodeHandoff {
  action: EngineAction.REQUEST_INPUT;
  question: string;
}

/** run 成功结束，汇总全部产物（键为 "<节点id>.<产物名>"）。 */
export interface ReportSuccess {
  action: EngineAction.REPORT_SUCCESS;
  run_id: string;
  outputs: ArtifactOutputs;
}

/**
 * run 失败结束，带上出错节点和错误信息。
 *
 * report_failure 是 run 状态机的一个终态输出，不是错误处理通道；异常表示这次调用没有产生
 * 合法的状态迁移。唯一的判断标准：这个失败是不是 run 自己的状态——进程此刻退出后，continue
 * 能否仅凭 run.json 再次得出同样的 report_failure（finalResult 正是只靠 RunState 重建它）。
 * 能，才落库 failed 并返回 report_failure；不能，就抛异常、不碰状态。
 *
 * 新增失败路径时按顺序三问，命中即停：
 * 1. 这次调用本身无效或过期？（--status 非法、--node / --revision 缺失或过期、分支与节点不匹配、
 *    retry 指到未选分支、缺 required 参数、工作流名不存在）→ 抛异常，不动状态。
 *    run 完全健康，只是调用方传错；落库会因一个 typo 杀掉正在跑的 run，正确恢复是改参数再调一次。
 * 2. run.json / 工作流定义 / 产物已经不可信？（run.json 解析失败、工作流哈希变了、
 *    assertRecordedArtifacts 发现产物被删、nextNodeAfter 等不变量错误、IO 错误）→ 抛异常，不写状态。
 *    没有命令能恢复，需要人介入；写 failed 要么写不进去，要么把引擎 bug 伪装成一次正常失败。
 * 3. 都不是，是 run 自己走不下去了。（agent 上报 failed；上报 completed 但声明产物缺失；
 *    派发时 inputs 解析失败）→ 节点与 run 落库 failed，返回 report_failure。
 *    这是执行路径的合法结果，状态可信，retry 或新开 run 是合理的下一步。
 *
 * 分类看情境不看函数：loadWorkflow 在 startRun 里失败属于第 1 类，在 loadRun 里属于第 2 类。
 * 第 1、2 类对 agent 同样是 { error } + 非零退出码，不必再细分类型。
 */
export interface ReportFailure {
  action: EngineAction.REPORT_FAILURE;
  run_id: string;
  node_id?: string;
  error: string;
  outputs: ArtifactOutputs;
}

/** run 已到终态。 */
export type RunFinished = ReportSuccess | ReportFailure;

/** continue / advance 之后 run 可能处于的下一步。 */
export type RunProgress = ExecuteNode | RequestInput | RunFinished;

/** 派发节点的结果：正常交接给 agent，或派发前失败（如输入引用无法解析）。 */
export type DispatchResult = ExecuteNode | ReportFailure;

/** 任一命令的返回值，agent 根据 action 决定下一步操作。 */
export type EngineResult = ChooseWorkflow | RunProgress;

/** Engine 返回给 Agent 的全部动作类型。 */
export const engineActions = Object.values(EngineAction);
