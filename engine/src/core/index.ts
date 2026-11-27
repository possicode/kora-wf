import { NodeStatus } from "../domain.js";
import {
  type AdvanceInput,
  type ChooseWorkflow,
  type ContinueInput,
  type DispatchResult,
  EngineAction,
  type EngineEnv,
  type RetryInput,
  type RunProgress,
  type StartInput,
} from "../protocol.js";
import { assertRecordedArtifacts } from "../state/artifacts.js";
import { discardNodeDirectory } from "../state/directory.js";
import { isRunFinished, nodeState } from "../state/schema.js";
import { createRun, loadRun } from "../state/store.js";
import { resetNode } from "../state/transitions.js";
import { dispatchNode, recordNodeReport, settleRun } from "./dispatch.js";
import { assertReportFitsNode, nodeAwaitingReport } from "./reports.js";
import { failureResult, finalResult, waitingResult } from "./results.js";
import {
  assertNodeCanRetry,
  entryNode,
  nextNodeAfter,
  nodeToContinue,
} from "./scheduling.js";
import { listWorkflows, loadWorkflow } from "../workflow/definition.js";
import { downstreamNodes, nodeById } from "../workflow/graph.js";
import { resolveWorkflowParams } from "../workflow/params.js";

/**
 * 引擎职责：节点内容由 agent 执行，引擎只负责节点顺序、run 状态持久化和产物校验。
 *
 * 一次 run 的主循环：
 * 1. `start` / `continue` / `retry` 返回 `execute_node`，给出节点、revision、context.yaml 和输出目录；
 * 2. agent 执行完用 `advance` 上报结果；
 * 3. 引擎判定成功 / 失败 / 等待，再推进下一节点。
 *
 * 每个命令的输入输出见 `protocol.ts`；本文件只保留命令编排，执行细节位于同目录的其他模块与 `state/`。
 */

/** 列出所有可用工作流，供 agent 让用户挑选后再 start；没有工作流时返回空清单。 */
export async function chooseWorkflow(env: Pick<EngineEnv, "skillRoot">): Promise<ChooseWorkflow> {
  const workflows = await listWorkflows(env.skillRoot);
  return { action: EngineAction.CHOOSE_WORKFLOW, workflows };
}

/** 新开一个 run：加载工作流、解析参数、写入初始状态，然后派发唯一的入口节点。 */
export async function startRun(env: EngineEnv, input: StartInput): Promise<DispatchResult> {
  const { workflow, digest } = await loadWorkflow(env.skillRoot, input.workflow);
  const params = resolveWorkflowParams(workflow, input.params);
  const run = await createRun(workflow, digest, params);

  return dispatchNode(env, run, entryNode(workflow), { outputs: "reset" });
}

/**
 * 继续一个已有 run：
 * - 已到终态 → 直接返回结论；
 * - 没有可继续的节点 → 收尾；
 * - 节点在等用户回答 → 原样重放问题（revision 不变）；
 * - 否则 → 接着执行该节点。
 */
export async function continueRun(env: EngineEnv, input: ContinueInput): Promise<RunProgress> {
  const run = await loadRun(env.skillRoot, input.runId);
  const { workflow, state } = run;

  if (isRunFinished(state)) return finalResult(state);

  const node = nodeToContinue(workflow, state);
  if (!node) return settleRun(run);

  if (nodeState(state, node.id).status === NodeStatus.WAITING) return waitingResult(run, node);

  // 派发前先核对历史产物，防止被手工删改后把失效路径交给下游节点。
  await assertRecordedArtifacts(state);
  return dispatchNode(env, run, node, { outputs: "keep" });
}

/**
 * 提交当前节点的执行结果：
 * - waiting → 返回问题；
 * - failed（含产物校验不通过）→ 返回失败；
 * - completed → 沿选中的出边派发下一个节点，没有后继就收尾。
 */
export async function advanceRun(env: EngineEnv, input: AdvanceInput): Promise<RunProgress> {
  const run = await loadRun(env.skillRoot, input.runId);

  if (isRunFinished(run.state)) return finalResult(run.state);

  const node = nodeAwaitingReport(run, input);
  assertReportFitsNode(node, input.report);

  const outcome = await recordNodeReport(run, node, input.report);
  switch (outcome.nodeStatus) {
    case NodeStatus.WAITING:
      return waitingResult(run, node);
    case NodeStatus.FAILED:
      return failureResult(run, node, outcome.error);
    case NodeStatus.COMPLETED: {
      const next = nextNodeAfter(run.workflow, run.state, node);
      if (!next) return settleRun(run);
      return dispatchNode(env, run, next, { outputs: "reset" });
    }
  }
}

/**
 * 从指定节点重试：保留上游结果，清除目标节点及全部下游节点的状态和产物，再派发目标节点。
 * 目标节点可以是任意生命周期状态；attempt 作为累计执行次数保留。
 */
export async function retryRun(env: EngineEnv, input: RetryInput): Promise<DispatchResult> {
  const run = await loadRun(env.skillRoot, input.runId);
  const node = nodeById(run.workflow, input.node);
  assertNodeCanRetry(run.workflow, run.state, node);

  const regenerated = [node, ...downstreamNodes(run.workflow, node.id)];

  // 目标节点和下游即将被重新生成，旧产物缺失不阻止重试；上游仍必须是完整可用的。
  await assertRecordedArtifacts(run.state, new Set(regenerated.map((candidate) => candidate.id)));

  // 目标节点也要先重置：派发时解析输入不能读到它自己即将被删除的旧产物。
  for (const candidate of regenerated) {
    resetNode(run.state, candidate.id);
    await discardNodeDirectory(run.dir, candidate.id);
  }
  return dispatchNode(env, run, node, { outputs: "reset" });
}
