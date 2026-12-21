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
 * 工作流定义的校验是例外：只导出校验入口与外部场景的规则组合（bundleChecks），
 * 单条规则与其余场景留在 engine 内部（全部场景见 `validation/scenarios.ts`），避免成为对外契约。
 * 校验只返回诊断，不写任何文件。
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
export { EXTERNAL_SKILL_NAME, WORKFLOW_NAME } from "./definition/schema.ts";
export { listWorkflows } from "./definition/source.ts";

// ─── 工作流校验 ─────────────────────────────────────────────────────────────

export { formatDiagnostic, inspectWorkflowText } from "./definition/inspect.ts";
export type { Inspection } from "./definition/inspect.ts";
export type { Diagnostic, DiagnosticSeverity } from "./protocol/diagnostics.ts";
export { DiagnosticCode } from "./protocol/diagnostics.ts";
export { RESERVED_SKILL_NAMES, SKILL_NAME } from "./validation/conventions/index.ts";
export { bundleChecks } from "./validation/scenarios.ts";
export type { BundleCheckOptions } from "./validation/scenarios.ts";

// ─── 领域类型 ───────────────────────────────────────────────────────────────

export type {
  ArtifactRecord,
  ArtifactType,
  ExternalSkillRef,
  Interaction,
  OutputSpec,
} from "./protocol/context.ts";
export type { JsonValue } from "./protocol/json.ts";
export type { WorkflowSummary } from "./protocol/commands.ts";
