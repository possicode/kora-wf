import { branchKeys } from "../definition/graph.ts";
import type { WorkflowNode } from "../definition/schema.ts";
import { verifyArtifact } from "../artifacts/scan.ts";
import type { ExternalSkillRef, Interaction, NodeContext } from "../protocol/context.ts";
import { EngineError, ErrorCode } from "../protocol/errors.ts";
import type { JsonObject } from "../protocol/json.ts";
import { type RunEvent, RunEventType } from "../run/events.ts";
import { stepPaths } from "../run/layout.ts";
import { visitCount } from "../run/query.ts";
import { type ReferencedArtifact, resolveInputs } from "./inputs.ts";
import type { Run, StepWrite } from "./run.ts";

/**
 * 派发规划（start / advance / retry 共用）：把一个节点变成「追加什么事件、写什么 step 目录」。
 * 不落盘；由命令连同其他事件一起提交。
 */

export interface DispatchPlan {
  events: RunEvent[];
  step?: StepWrite;
}

export interface DispatchOptions {
  ignoreVisitLimit?: boolean;
  resolveExternalSkill?: ((skill: string) => string | undefined) | undefined;
}

/** 解析节点 skill_dependencies 的外部技能：返回已解析的引用与找不到的名称。 */
export function resolveExternalSkillRefs(
  node: WorkflowNode,
  resolveExternalSkill?: (skill: string) => string | undefined,
): { refs: ExternalSkillRef[]; missing: string[] } {
  const refs: ExternalSkillRef[] = [];
  const missing: string[] = [];
  for (const name of node.skill_dependencies) {
    const resolved = resolveExternalSkill?.(name);
    if (resolved === undefined) missing.push(name);
    else refs.push({ name, path: resolved });
  }
  return { refs, missing };
}

/**
 * - 已达 max_visits → 追加一个 failed step（自动调度到此为止，由用户决定是否 retry）；
 * - 必需输入无法解析 → 追加一个 failed step（run 自己走不下去）；
 * - 被引用的已记录产物不在了 → RUN_CORRUPTED（状态不可信，可 retry 产出它的节点）；
 * - 否则追加一个 running step，并准备它的 context.yaml。
 *
 * `run.state` 必须已包含本命令此前的事件（如刚完成的节点、重试回退）。
 * retry 是用户的显式决定，传 `ignoreVisitLimit` 跳过上限。
 */
export async function planDispatch(
  run: Run,
  node: WorkflowNode,
  at: string,
  options: DispatchOptions = {},
): Promise<DispatchPlan> {
  const limitIssue = options.ignoreVisitLimit ? undefined : visitLimitIssue(run, node);
  if (limitIssue) return reject(node, limitIssue, at);

  const external = resolveExternalSkillRefs(node, options.resolveExternalSkill);
  if (external.missing.length > 0) {
    return reject(
      node,
      `Node "${node.id}" requires unavailable external skill(s): ${external.missing.join(", ")}`,
      at,
    );
  }

  const resolution = resolveInputs(node, run.state);
  if (resolution.issues.length > 0) return reject(node, resolution.issues.join("; "), at);
  await assertArtifactsIntact(run, node, resolution.artifacts);

  const seq = run.state.steps.length + 1;
  const paths = stepPaths(run.paths.dir, { seq, node: node.id });
  return {
    events: [{ type: RunEventType.STEP_STARTED, node: node.id, at }],
    step: {
      paths,
      context: buildContext(
        run,
        node,
        { seq, outputDir: paths.outputDir },
        resolution.inputs,
        [],
        external.refs,
      ),
      fresh: true,
    },
  };
}

/** 组装 context.yaml 的内容。 */
export function buildContext(
  run: Run,
  node: WorkflowNode,
  step: { seq: number; outputDir: string },
  inputs: JsonObject,
  interactions: Interaction[],
  skillDependencies: ExternalSkillRef[],
): NodeContext {
  return {
    run_id: run.state.run_id,
    workflow: run.workflow.id,
    node: {
      id: node.id,
      ...(node.name !== undefined ? { name: node.name } : {}),
      skill: node.skill,
    },
    step: step.seq,
    workspace_root: run.state.workspace_root,
    output_directory: step.outputDir,
    inputs,
    outputs: node.outputs,
    branches: branchKeys(node),
    interactions,
    skill_dependencies: skillDependencies,
  };
}

function reject(node: WorkflowNode, error: string, at: string): DispatchPlan {
  return { events: [{ type: RunEventType.STEP_REJECTED, node: node.id, error, at }] };
}

function visitLimitIssue(run: Run, node: WorkflowNode): string | undefined {
  if (node.max_visits === undefined) return undefined;
  if (visitCount(run.state, node.id) < node.max_visits) return undefined;
  return (
    `Node "${node.id}" reached max_visits (${node.max_visits}); ` +
    `retry it to allow one more visit`
  );
}

async function assertArtifactsIntact(
  run: Run,
  node: WorkflowNode,
  artifacts: readonly ReferencedArtifact[],
): Promise<void> {
  for (const artifact of artifacts) {
    const issue = await verifyArtifact(artifact.record);
    if (!issue) continue;
    throw new EngineError(
      ErrorCode.RUN_CORRUPTED,
      `Run "${run.state.run_id}": input \${${artifact.expression}} of node "${node.id}" at ` +
        `${artifact.record.path} ${issue}; retry node "${artifact.node}" to regenerate it`,
    );
  }
}
