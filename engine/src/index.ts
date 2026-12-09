/**
 * engine 的对外入口：外部读者（board、CLI）从磁盘读取或校验 run 与工作流所需的只读能力。
 *
 * 只依赖本文件，不直接触达 engine 内部结构：
 * - 磁盘布局由 `run/layout.ts` 定义，读者不再自己拼路径；
 * - 派生规则由 `run/query.ts` 定义，读者不再自己实现一遍；
 * - 数据结构由 `run/schema.ts`、`definition/schema.ts` 定义，读者直接复用类型。
 *
 * 这里刻意不导出写入入口：`run.json`、`workflow.json` 都是 engine 写出的，
 * 读者无需（也不应该）再校验一次 run 结构，只需要挡住版本不兼容与文件读不出来。
 *
 * 工作流定义的校验是例外：规则集中在 `definition/checks`（能否运行）与 `conventions`
 * （命名与技能文档约定），全部在这里导出。调用方用 inspectWorkflow / inspectWorkflowText
 * 执行自己挑选的规则组合，只返回诊断，不写任何文件。
 */

// ─── 磁盘布局 ───────────────────────────────────────────────────────────────

export { isRunId, runPaths, runsDir } from "./run/layout.ts";
export type { RunPaths } from "./run/layout.ts";

// ─── run.json ───────────────────────────────────────────────────────────────

export { RUN_SCHEMA_VERSION } from "./run/schema.ts";
export type { RunState, RunStatus, Step, StepStatus } from "./run/schema.ts";
export {
  headStep,
  latestCompleted,
  latestStep,
  pendingQuestion,
  runStatus,
  visitCount,
} from "./run/query.ts";

// ─── 工作流定义 ─────────────────────────────────────────────────────────────

export type { ParamSpec, Workflow, WorkflowNode } from "./definition/schema.ts";
export { WORKFLOW_NAME } from "./definition/schema.ts";
export {
  formatDiagnostic,
  inspectWorkflow,
  inspectWorkflowText,
  listWorkflows,
} from "./definition/source.ts";
export type { Inspection } from "./definition/source.ts";

// ─── 工作流校验规则 ─────────────────────────────────────────────────────────

export {
  CheckStage,
  boundedLoops,
  distinctBranchTargets,
  graphChecks,
  hasError,
  knownEdgeTargets,
  nodesCanEnd,
  reachableNodes,
  runChecks,
  skillsExist,
  startChecks,
  uniqueNodeIds,
  validReferences,
  workflowIdMatches,
} from "./definition/checks/index.ts";
export type {
  Diagnostic,
  DiagnosticSeverity,
  StartCheckOptions,
  WorkflowCheck,
} from "./definition/checks/index.ts";
export {
  DRIVER_SKILL,
  RESERVED_SKILL_NAMES,
  RESERVED_WORKFLOW_IDS,
  SKILL_NAME,
  authoringChecks,
  inspectSkillDoc,
  reservedNames,
  skillDocs,
  skillNamePattern,
} from "./conventions/index.ts";
export type {
  AuthoringCheckOptions,
  SkillDocExpectation,
  SkillDocIssue,
} from "./conventions/index.ts";

// ─── 领域类型 ───────────────────────────────────────────────────────────────

export type { ArtifactRecord, ArtifactType, Interaction, OutputSpec } from "./protocol/context.ts";
export type { JsonValue } from "./protocol/json.ts";
export type { WorkflowSummary } from "./protocol/commands.ts";
