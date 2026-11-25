import type { WorkflowSummary, OutputSpec } from "./workflow/schema.js";
import type { ArtifactState } from "./state/schema.js";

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
  params?: Record<string, unknown>;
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

// ─── 节点上报 ────────────────────────────────────────────────────────────────

/** Agent 通过 advance 提交的节点结果状态。 */
export const nodeReportStatuses = ["completed", "waiting", "failed"] as const;

/** 节点结果：每种状态只携带它需要的字段。 */
export type NodeReport =
  | { status: "completed"; branch?: string }
  | { status: "waiting"; question: string }
  | { status: "failed"; error: string };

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

  if (status === "completed") {
    const branch = raw.branch?.trim();
    return branch ? { status, branch } : { status };
  }

  if (raw.branch !== undefined) {
    throw new Error(
      `Only "completed" reports may select a branch; cannot report a branch with status "${status}"`,
    );
  }

  if (status === "waiting") {
    const question = raw.question?.trim() ?? "";
    if (question === "") throw new Error(`Cannot report "waiting" without a question`);
    return { status, question };
  }

  const error = raw.error ?? "";
  if (error.trim() === "") throw new Error(`Cannot report "failed" without an error`);
  return { status, error };
}

function isReportStatus(value: string | undefined): value is NodeReport["status"] {
  return (nodeReportStatuses as readonly (string | undefined)[]).includes(value);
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
  inputs: Record<string, unknown>;
  /** 节点必须在 output_directory 下产出的文件 / 目录。 */
  outputs: Record<string, OutputSpec>;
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

/** 列出可用工作流，供 agent 让用户挑选。 */
export interface ChooseWorkflow {
  action: "choose_workflow";
  workflows: WorkflowSummary[];
}

/** 请 agent 执行一个节点。 */
export interface ExecuteNode extends NodeHandoff {
  action: "execute_node";
}

/** 节点在等待用户回答。 */
export interface RequestInput extends NodeHandoff {
  action: "request_input";
  question: string;
}

/** run 成功结束，汇总全部产物（键为 "<节点id>.<产物名>"）。 */
export interface ReportSuccess {
  action: "report_success";
  run_id: string;
  outputs: Record<string, ArtifactState>;
}

/** run 失败结束，带上出错节点和错误信息。 */
export interface ReportFailure {
  action: "report_failure";
  run_id: string;
  node_id?: string;
  error: string;
  outputs: Record<string, ArtifactState>;
}

/** run 已到终态。 */
export type RunFinished = ReportSuccess | ReportFailure;

/** continue / advance 之后 run 可能处于的下一步。 */
export type RunProgress = ExecuteNode | RequestInput | RunFinished;

/** 派发节点的结果：正常交接给 agent，或派发前失败（如输入引用无法解析）。 */
export type DispatchResult = ExecuteNode | ReportFailure;

/** 任一命令的返回值，agent 根据 action 决定下一步操作。 */
export type EngineResult = ChooseWorkflow | RunProgress;

const ENGINE_ACTIONS: Record<EngineResult["action"], true> = {
  choose_workflow: true,
  execute_node: true,
  request_input: true,
  report_success: true,
  report_failure: true,
};

/** Engine 返回给 Agent 的全部动作类型；与 EngineResult 双向对齐，漏加会编译失败。 */
export const engineActions = Object.keys(ENGINE_ACTIONS) as EngineResult["action"][];
