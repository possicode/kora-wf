/**
 * Board 的协议内核：接口 DTO、领域类型与线上常量。
 *
 * 本包被 server、web 与 engine 共同消费，因此必须零依赖：
 * 不 import 任何外部包，不出现 `node:*` 与 DOM 全局；`types: []` 保证两边的全局类型都不会被偷偷引入。
 * `codes.ts` / `protocol.ts` 只允许 `as const` 常量与类型，不含运行时代码。
 *
 * 领域类型与 engine（engine/src/index.ts 暴露的类型）结构一致；board 的读取层
 * 直接把 engine 的返回值赋给这些 DTO，字段或类型一旦漂移，`pnpm run typecheck` 会报错，
 * 不需要靠人工同步。
 */

import { BOARD_EVENT } from "./protocol.ts";

// ─── 响应包装 ──────────────────────────────────────────────────────────────

/**
 * 统一响应格式。除 SSE（`GET /api/events`）外，所有接口的 HTTP 状态恒为 200，
 * 只按 code 判断结果：0 成功；非 0 失败，此时 data 为 null。
 * 响应码定义见 codes.ts。
 */
export interface ApiResponse<T = unknown> {
  code: number;
  msg: string;
  data: T;
}

// ─── 接口数据 ──────────────────────────────────────────────────────────────

/** 派生的 run 状态。 */
export type RunStatus = "active" | "succeeded" | "failed";

export type StepStatus = "running" | "waiting" | "completed" | "failed";

/** 节点状态：有效时间线上最近一次 step 的状态；没有 step 为 idle。 */
export type NodeStatus = "idle" | StepStatus;

export interface WorkspaceInfo {
  root: string;
  /** 实际使用的工作流目录；未安装 kora-wf 技能时为 null。 */
  workflow_dir: string | null;
}

/** `POST /api/overview`：列表页一次拿全，避免多次请求之间的状态不一致。 */
export interface BoardOverview {
  workspace: WorkspaceInfo;
  workflows: WorkflowSummary[];
  /** 本工作区当前页的 run，按创建时间倒序。 */
  runs: RunSummary[];
  /** 本工作区全部 run 的数量。 */
  total: number;
  /** 当前页码（从 1 开始）；超出总页数时 runs 为空。 */
  page: number;
  /** 每页条数。 */
  page_size: number;
  /** 总页数；没有 run 时为 1。 */
  total_pages: number;
  /** 每个工作流最近一次 run 的创建时间；工作流预览页左栏用，不受分页影响。 */
  workflow_last_run_at: Record<string, string>;
}

/** 列表与详情共用的 run 摘要；`title` 是用户可见的运行标题。 */
export interface RunSummary {
  run_id: string;
  title: string;
  workflow_id: string;
  status: RunStatus;
  /** 有效时间线最后一个 step 的节点。 */
  current_node: string;
  created_at: string;
}

export interface NodeState {
  status: NodeStatus;
  /** 有效时间线上的执行次数。 */
  visits: number;
  /** waiting 时等待回答的问题。 */
  question?: string;
  /** failed 时的原因。 */
  error?: string;
  /** completed 时选中的分支。 */
  branch?: string;
  /** 最近一次完成的执行产出的产物。 */
  outputs: Record<string, ArtifactRecord>;
}

export interface RunDetail extends RunSummary {
  workspace_root: string;
  params: Record<string, JsonValue>;
  /** run 启动时的工作流快照；画图以它为准。 */
  workflow: WorkflowDefinition;
  /** 完整时间线，含已作废的 step。 */
  steps: Step[];
  nodes: Record<string, NodeState>;
}

/** `POST /api/workflow`：工作流目录中的一份定义，只画图不叠加状态。 */
export interface WorkflowDetail {
  /** 工作流 YAML 的绝对路径。 */
  source: string;
  workflow: WorkflowDefinition;
}

/** SSE 事件 `run-changed` 的数据。SSE 不套 ApiResponse：事件名即类型，没有成功 / 失败语义。 */
export interface RunChangedEvent {
  run_id: string;
}

/**
 * 推送事件表：事件名 → 数据。EventBus 按它约束 subscribe / publish，
 * 新增事件在这里加一行即可。
 */
export interface BoardEvents {
  [BOARD_EVENT.RUN_CHANGED]: RunChangedEvent;
}

// ─── 领域类型（RunDetail 内嵌） ────────────────────────────────────────────

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

export type ArtifactType = "file" | "directory";

export interface ParamSpec {
  default?: JsonValue;
  required?: boolean;
  description?: string;
}

export interface OutputSpec {
  path: string;
  type: ArtifactType;
  required: boolean;
}

export interface WorkflowNode {
  id: string;
  name?: string;
  skill: string;
  /** next 与 branch 都不写即终点。 */
  next?: string;
  /** 分支键 → 目标节点 id 或 "$end"。 */
  branch?: Record<string, string>;
  max_visits?: number;
  /** 交给节点技能的静态输入；早期快照可能缺省。 */
  inputs?: Record<string, JsonValue>;
  outputs: Record<string, OutputSpec>;
}

export interface WorkflowDefinition {
  id: string;
  description?: string;
  params: Record<string, ParamSpec>;
  /** 第一个节点是入口。 */
  nodes: WorkflowNode[];
}

export interface WorkflowSummary {
  id: string;
  description?: string;
  params: Record<string, ParamSpec>;
}

export interface ArtifactRecord {
  /** 绝对路径。 */
  path: string;
  type: ArtifactType;
}

export interface Interaction {
  question: string;
  answer?: string;
}

export interface Step {
  seq: number;
  node: string;
  status: StepStatus;
  started_at: string;
  finished_at?: string;
  interactions: Interaction[];
  outputs?: Record<string, ArtifactRecord>;
  branch?: string;
  error?: string;
  /** 被重试作废时，发起回退的 step 序号。 */
  superseded_by?: number;
}

export * from "./codes.ts";
export * from "./protocol.ts";
