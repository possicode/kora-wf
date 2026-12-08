import type { ArtifactRecord } from "./context.ts";
import type { JsonObject, JsonValue } from "./json.ts";

/**
 * Agent ↔ Engine 命令协议：每个命令收什么、回什么。
 *
 * | 命令     | 输入          | 输出           |
 * | -------- | ------------- | -------------- |
 * | choose   | —             | ChooseWorkflow |
 * | start    | StartInput    | RunProgress    |
 * | continue | ContinueInput | RunProgress    |
 * | advance  | AdvanceInput  | RunProgress    |
 * | answer   | AnswerInput   | RunProgress    |
 * | retry    | RetryInput    | RunProgress    |
 * | lint     | LintInput     | WorkflowLintResult |
 *
 * 命令错误的输出见 errors.ts。
 */

// ─── 运行环境 ────────────────────────────────────────────────────────────────

/** 由宿主适配层（bin.ts）组装，engine 内部不读环境变量、不拼宿主路径。 */
export interface EngineEnv {
  /** agent 所在工作区，start 时记入 run。 */
  workspaceRoot: string;
  /** 数据根目录，run 存放在 <dataDir>/runs/<run_id>/。 */
  dataDir: string;
  /** 工作流目录，存放 <id>.yaml。 */
  workflowDir: string;
  /** 可选：检查节点执行者是否存在，供 start 与 lint 共用。 */
  skillExists?: (skill: string) => boolean;
}

// ─── 命令输入 ────────────────────────────────────────────────────────────────

export interface StartInput {
  workflow: string;
  /** 覆盖参数默认值；字符串按参数声明的类型解析。 */
  params?: JsonObject;
}

export interface ContinueInput {
  runId: string;
}

export interface AdvanceInput {
  runId: string;
  /** 最近一次 execute_node 返回的 ticket；run 已到终态时可以不带。 */
  ticket?: string | undefined;
  report: NodeReport;
}

export interface AnswerInput {
  runId: string;
  /** 最近一次 request_input 返回的 ticket。 */
  ticket?: string | undefined;
  answer: string;
}

export interface RetryInput {
  runId: string;
  node: string;
}

export interface LintInput {
  workflowPath: string;
  skillsDir?: string;
}

// ─── 节点上报 ────────────────────────────────────────────────────────────────

export enum ReportStatus {
  COMPLETED = "completed",
  WAITING = "waiting",
  FAILED = "failed",
}

export const reportStatuses: readonly ReportStatus[] = Object.values(ReportStatus);

/** 节点结果：每种状态只携带它需要的字段。 */
export type NodeReport =
  | { status: ReportStatus.COMPLETED; branch?: string }
  | { status: ReportStatus.WAITING; question: string }
  | { status: ReportStatus.FAILED; error: string };

// ─── 命令输出 ────────────────────────────────────────────────────────────────

export enum EngineAction {
  CHOOSE_WORKFLOW = "choose_workflow",
  EXECUTE_NODE = "execute_node",
  REQUEST_INPUT = "request_input",
  RUN_SUCCEEDED = "run_succeeded",
  RUN_FAILED = "run_failed",
}

export interface ParamSummary {
  default?: JsonValue | undefined;
  required?: boolean | undefined;
  description?: string | undefined;
}

export interface WorkflowSummary {
  id: string;
  description?: string;
  params: Record<string, ParamSummary>;
  /** 工作流文件的绝对路径。 */
  source: string;
}

export interface ChooseWorkflow {
  action: EngineAction.CHOOSE_WORKFLOW;
  workflows: WorkflowSummary[];
}

/** 把一次节点执行交给 agent 所需的全部信息。 */
export interface NodeHandoff {
  run_id: string;
  node_id: string;
  skill: string;
  /** 交接凭证，已填入 next 的模板。 */
  ticket: string;
  context_path: string;
  output_directory: string;
}

/**
 * 下一步子命令模板：
 * - 不含脚本路径，由驱动技能自行拼接；
 * - run_id、ticket、分支键已填入（均不含空白与引号）；
 * - `"<...>"` 是占位符，自由文本由 agent 填写并负责转义。
 */
export const QUESTION_PLACEHOLDER = "<问题>";
export const ERROR_PLACEHOLDER = "<原因>";
export const ANSWER_PLACEHOLDER = "<用户原话>";

/** execute_node 的候选：按上报状态各一项；completed 有分支时每个分支一条。 */
export interface ExecuteNext {
  completed: string[];
  waiting: string;
  failed: string;
}

/** request_input 的下一步：用户回答后提交。 */
export interface RequestNext {
  answer: string;
}

export interface ExecuteNode extends NodeHandoff {
  action: EngineAction.EXECUTE_NODE;
  next: ExecuteNext;
}

export interface RequestInput extends NodeHandoff {
  action: EngineAction.REQUEST_INPUT;
  question: string;
  next: RequestNext;
}

/** 各节点最新一次完成的产物，键为 "<节点id>.<产物名>"。 */
export type RunOutputs = Record<string, ArtifactRecord>;

export interface RunSucceeded {
  action: EngineAction.RUN_SUCCEEDED;
  run_id: string;
  outputs: RunOutputs;
}

export interface RunFailed {
  action: EngineAction.RUN_FAILED;
  run_id: string;
  node_id: string;
  error: string;
  outputs: RunOutputs;
}

export type RunProgress = ExecuteNode | RequestInput | RunSucceeded | RunFailed;

export interface WorkflowLintProblem {
  code: string;
  severity: "error" | "warning";
  node_id?: string;
  path?: string;
  message: string;
}

export interface WorkflowLintResult {
  ok: boolean;
  workflow_id: string | null;
  problems: WorkflowLintProblem[];
}

export type EngineResult = ChooseWorkflow | RunProgress | WorkflowLintResult;
