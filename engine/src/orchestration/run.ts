import { findNode } from "../definition/graph.ts";
import type { Workflow, WorkflowNode } from "../definition/schema.ts";
import { readWorkflowSnapshot } from "../definition/source.ts";
import type { NodeContext } from "../protocol/context.ts";
import type { EngineEnv } from "../protocol/commands.ts";
import { EngineError, ErrorCode } from "../protocol/errors.ts";
import type { RunEvent } from "../run/events.ts";
import { type RunPaths, type StepPaths, runPaths } from "../run/layout.ts";
import { applyEvents } from "../run/apply.ts";
import { activeSteps, headStep } from "../run/query.ts";
import { type RunState, type Step, StepStatus } from "../run/schema.ts";
import { readRunState, withRunLock, writeRunState, writeStepContext } from "../run/store.ts";
import { snapshotChecks } from "../validation/scenarios.ts";
import { successorOf } from "./schedule.ts";

/**
 * 一次 run 在内存中的全貌（状态 + 快照 + 路径），以及加载、加锁、落盘。
 */

export interface Run {
  paths: RunPaths;
  state: RunState;
  workflow: Workflow;
}

/** 随事件一起落盘的 step 目录写入。 */
export interface StepWrite {
  paths: StepPaths;
  context: NodeContext;
  /** true：新 step，清空目录后写入；false：同一 step 只覆盖 context.yaml。 */
  fresh: boolean;
}

/** 只读加载：run.json + 工作流快照，并检查二者一致。 */
export async function loadRun(env: EngineEnv, runId: string): Promise<Run> {
  const paths = runPaths(env.dataDir, runId);
  const state = await readRunState(paths);
  const workflow = await readWorkflowSnapshot(paths.workflowFile, snapshotChecks);
  const run: Run = { paths, state, workflow };
  assertTimelineMatchesWorkflow(run);
  return run;
}

/** 写命令的外壳：持锁、加载、执行。 */
export async function withRun<T>(
  env: EngineEnv,
  runId: string,
  fn: (run: Run) => Promise<T>,
): Promise<T> {
  const paths = runPaths(env.dataDir, runId);
  return withRunLock(paths, async () => fn(await loadRun(env, runId)));
}

/**
 * 一个命令的唯一一次提交：先写 step 目录，再应用事件并原子写入 run.json，
 * 成功后才替换内存中的状态。
 */
export async function persist(
  run: Run,
  events: readonly RunEvent[],
  step?: StepWrite,
): Promise<void> {
  if (step) await writeStepContext(step.paths, step.context, { fresh: step.fresh });
  const next = applyEvents(run.state, events);
  await writeRunState(run.paths, next);
  run.state = next;
}

/** step 对应的节点；快照中找不到说明 run 已损坏。 */
export function nodeOfStep(run: Run, step: Step): WorkflowNode {
  const node = findNode(run.workflow, step.node);
  if (!node) {
    throw new EngineError(
      ErrorCode.RUN_CORRUPTED,
      `Run "${run.state.run_id}": step ${step.seq} refers to unknown node "${step.node}"`,
    );
  }
  return node;
}

/**
 * 时间线与快照的一致性：
 * - 每个 step 的节点都存在；分支节点完成时记录了已声明的分支键；
 * - head 为 completed 时没有后继（完成与派发下一个总在同一次提交里写入）。
 */
function assertTimelineMatchesWorkflow(run: Run): void {
  const corrupted = (message: string): EngineError =>
    new EngineError(ErrorCode.RUN_CORRUPTED, `Run "${run.state.run_id}": ${message}`);

  if (run.state.workflow_id !== run.workflow.id) {
    throw corrupted(`snapshot is workflow "${run.workflow.id}", expected "${run.state.workflow_id}"`);
  }
  for (const step of activeSteps(run.state)) {
    const node = nodeOfStep(run, step);
    if (step.status !== StepStatus.COMPLETED || !node.branch) continue;
    if (step.branch === undefined || !Object.hasOwn(node.branch, step.branch)) {
      throw corrupted(`step ${step.seq} completed branch node "${node.id}" without a valid branch`);
    }
  }

  const last = headStep(run.state);
  if (last.status === StepStatus.COMPLETED) {
    const next = successorOf(run.workflow, nodeOfStep(run, last), last.branch);
    if (next) throw corrupted(`step ${last.seq} completed but successor "${next.id}" never started`);
  }
}
