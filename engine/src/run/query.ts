import type { ArtifactRecord } from "../protocol/context.ts";
import { type RunState, RunStatus, type Step, StepStatus } from "./schema.ts";

/**
 * 从时间线派生的全部量。只读、纯函数。
 * 有效时间线 = 去掉被回退作废的 step；head = 有效时间线最后一个 step。
 */

export function activeSteps(state: RunState): Step[] {
  return state.steps.filter((step) => step.superseded_by === undefined);
}

export function headStep(state: RunState): Step {
  const step = activeSteps(state).at(-1);
  if (!step) throw new Error(`Run "${state.run_id}" has no steps`);
  return step;
}

export function runStatus(state: RunState): RunStatus {
  switch (headStep(state).status) {
    case StepStatus.RUNNING:
    case StepStatus.WAITING:
      return RunStatus.ACTIVE;
    case StepStatus.COMPLETED:
      return RunStatus.SUCCEEDED;
    case StepStatus.FAILED:
      return RunStatus.FAILED;
  }
}

/** 交接凭证：step 序号 + 已回答的问题数。每次派发或回答都会让它变化。 */
export function ticketOf(step: Step): string {
  const answered = step.interactions.filter((item) => item.answer !== undefined).length;
  return `${step.seq}.${answered}`;
}

/** 有效时间线上该节点最近一次执行。 */
export function latestStep(state: RunState, nodeId: string): Step | undefined {
  return activeSteps(state).findLast((step) => step.node === nodeId);
}

/** 有效时间线上该节点的执行次数（含失败的）。 */
export function visitCount(state: RunState, nodeId: string): number {
  return activeSteps(state).filter((step) => step.node === nodeId).length;
}

/** 有效时间线上该节点最近一次完成的执行。 */
export function latestCompleted(state: RunState, nodeId: string): Step | undefined {
  return activeSteps(state).findLast(
    (step) => step.node === nodeId && step.status === StepStatus.COMPLETED,
  );
}

/** 每个节点最近一次完成的产物，键为 "<节点id>.<产物名>"。 */
export function latestOutputs(state: RunState): Record<string, ArtifactRecord> {
  const latestByNode = new Map<string, Step>();
  for (const step of activeSteps(state)) {
    if (step.status === StepStatus.COMPLETED) latestByNode.set(step.node, step);
  }
  const outputs: Record<string, ArtifactRecord> = {};
  for (const [nodeId, step] of latestByNode) {
    for (const [name, record] of Object.entries(step.outputs ?? {})) {
      outputs[`${nodeId}.${name}`] = record;
    }
  }
  return outputs;
}

/** 等待中的问题：head 最后一个 interaction。 */
export function pendingQuestion(step: Step): string {
  return step.interactions.at(-1)?.question ?? "";
}
