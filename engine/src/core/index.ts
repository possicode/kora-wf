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
import { commitTransition } from "../state/transitions.js";
import { dispatchNode, recordNodeReport, settleRun } from "./dispatch.js";
import { nodeAwaitingReport } from "./reports.js";
import { failureResult, finalResult, waitingResult } from "./results.js";
import { createRun, loadRun, type Run } from "./run.js";
import { assertNodeCanRetry, entryNode, nextNodeAfter } from "./scheduling.js";
import { listWorkflows, loadWorkflow } from "../workflow/definition.js";
import { downstreamNodes, nodeById } from "../workflow/graph.js";
import { resolveWorkflowParams } from "../workflow/params.js";
import type { WorkflowNode } from "../workflow/schema.js";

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
 * 继续一个已有 run：先看 run 是否已到终态，再按当前节点的状态决定下一步：
 * - waiting → 原样重放问题（revision 不变）；
 * - pending / running → 节点被中断，接着执行；
 * - completed → 解析后继；没有后继就收尾；
 * - failed → 收尾；
 * - skipped → 当前节点不可能被跳过，属于状态损坏。
 */
export async function continueRun(env: EngineEnv, input: ContinueInput): Promise<RunProgress> {
  const run = await loadRun(env.skillRoot, input.runId);
  const { workflow, state } = run;

  if (isRunFinished(state)) return finalResult(state);

  // 只有新建后、入口节点派发前中断时才没有当前节点。
  if (state.current_node_id === undefined) {
    return resumeNode(env, run, entryNode(workflow));
  }

  const status = nodeState(state, state.current_node_id).status;
  const current = nodeById(workflow, state.current_node_id);

  switch (status) {
    case NodeStatus.WAITING:
      // 原样重放问题，revision 不变。
      return waitingResult(run, current);

    case NodeStatus.PENDING:
    case NodeStatus.RUNNING:
      // 节点被中断，接着执行。
      return resumeNode(env, run, current);

    case NodeStatus.COMPLETED: {
      // 节点结果已落盘、下一个节点尚未交接时中断：直接解析后继。
      const next = nextNodeAfter(workflow, state, current);
      return next ? resumeNode(env, run, next) : settleRun(run);
    }

    case NodeStatus.FAILED:
      return settleRun(run);

    case NodeStatus.SKIPPED:
      throw new Error(`Current node "${current.id}" cannot be skipped`);
  }
}

/** 续跑一个节点：先核对历史产物，防止被手工删改后把失效路径交给下游节点。 */
async function resumeNode(
  env: EngineEnv,
  run: Run,
  node: WorkflowNode,
): Promise<DispatchResult> {
  await assertRecordedArtifacts(run.state);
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
  // 先落盘重置再删目录，保证 run.json 不会指向已被删除的产物。
  await commitTransition(run, {
    nodes: regenerated.map((candidate) => ({ id: candidate.id, status: NodeStatus.PENDING })),
  });
  for (const candidate of regenerated) {
    await discardNodeDirectory(run.dir, candidate.id);
  }
  return dispatchNode(env, run, node, { outputs: "reset" });
}
