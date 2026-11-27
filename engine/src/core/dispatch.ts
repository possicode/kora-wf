import { type JsonObject, NodeStatus, RunStatus } from "../domain.js";
import type {
  DispatchResult,
  EngineEnv,
  NodeContext,
  NodeReport,
  ReportFailure,
  RunFinished,
} from "../protocol.js";
import { scanOutputs } from "../state/artifacts.js";
import { nodePaths } from "../state/layout.js";
import { prepareNodeDirectory } from "../state/directory.js";
import { type ArtifactOutputs, nodeState } from "../state/schema.js";
import {
  commitNodeChanges,
  commitRunTransition,
  markNodeCompleted,
  markNodeFailed,
  markNodeRunning,
  markNodeWaiting,
} from "../state/transitions.js";
import { resolveInputs } from "../workflow/inputs.js";
import type { WorkflowNode } from "../workflow/schema.js";
import { executeResult, failureResult, finalResult } from "./results.js";
import { requireBranch } from "./reports.js";
import type { Run } from "./run.js";
import { assertWorkflowSettled, skipUnselectedBranches } from "./scheduling.js";

/**
 * 节点生命周期中会写状态的三个动作：
 * - dispatchNode：把节点交给 agent 执行（→ running）；
 * - recordNodeReport：记录 agent 交回的结果（→ waiting / failed / completed）；
 * - settleRun：没有节点可执行时结束整个 run（→ completed / failed）。
 */

export interface DispatchOptions {
  /**
   * 节点输出目录如何处理：
   * - reset：清空后重新开始（首次执行、重试、推进到新节点）；
   * - keep：保留已有产物继续（continue 续跑被中断或等待中的节点）。
   */
  outputs: "reset" | "keep";
}

/**
 * 把节点交给 agent：组装 context、准备节点目录、节点进入 running、revision +1 并落盘。
 * 输入解析失败时节点直接记为 failed 并返回 report_failure，不抛异常。
 */
export async function dispatchNode(
  env: EngineEnv,
  run: Run,
  node: WorkflowNode,
  options: DispatchOptions,
): Promise<DispatchResult> {
  const keepOutputs = options.outputs === "keep";

  const resolution = resolveInputs(node.inputs, run.state);
  if (!resolution.ok) {
    return failDispatch(run, node, resolution.issues.join("; "));
  }

  const context = nodeContext(env, run, node, resolution.inputs);
  await prepareNodeDirectory(run.dir, node.id, context, { reset: !keepOutputs });

  markNodeRunning(run.state, node.id, { keepOutputs });
  await commitRunTransition(run, {
    status: RunStatus.RUNNING,
    currentNodeId: node.id,
    bumpRevision: true,
  });
  return executeResult(run, node);
}

/**
 * 节点上报经引擎判定后的最终结果。
 * 注意它不等同于 report.status：上报 completed 但产物校验失败时会降级为 failed。
 */
export type NodeOutcome =
  | { nodeStatus: NodeStatus.WAITING }
  | { nodeStatus: NodeStatus.FAILED; error: string }
  | { nodeStatus: NodeStatus.COMPLETED };

/**
 * 判定节点上报并落盘，只负责状态迁移，不构造响应、不调度后继：
 * - waiting：节点暂停等待输入，run 进入 waiting，revision +1；
 * - failed：上报失败或产物缺失，节点和 run 都记为 failed；
 * - completed：节点完成并跳过未选分支；run 级交接由调用方随后 dispatch 下一个节点完成。
 */
export async function recordNodeReport(
  run: Run,
  node: WorkflowNode,
  report: NodeReport,
): Promise<NodeOutcome> {
  const { outputDir } = nodePaths(run.dir, node.id);
  // 每种上报都要记录当前已有的产物：waiting / failed 保留半成品，completed 还要求全部合格。
  const scan = await scanOutputs(outputDir, node.outputs);

  switch (report.status) {
    case NodeStatus.WAITING:
      markNodeWaiting(run.state, node.id, report.question, scan.outputs);
      await commitRunTransition(run, {
        status: RunStatus.WAITING,
        currentNodeId: node.id,
        bumpRevision: true,
      });
      return { nodeStatus: NodeStatus.WAITING };

    case NodeStatus.FAILED:
      return failNode(run, node, report.error, scan.outputs);

    case NodeStatus.COMPLETED: {
      // 分支是否合法属于「调用无效」，必须在任何写状态之前抛出。
      const branch = node.branch ? requireBranch(node, report.branch) : undefined;
      if (scan.issues.length > 0) {
        return failNode(run, node, scan.issues.join("; "), scan.outputs);
      }
      markNodeCompleted(run.state, node.id, scan.outputs, branch);
      if (node.branch) skipUnselectedBranches(run.workflow, run.state, node);
      // 先落盘节点结果，避免进程在此中断后重做整个节点；run 级交接由随后的
      // dispatchNode 覆盖 current_node_id 完成，这里不置空。
      await commitNodeChanges(run);
      return { nodeStatus: NodeStatus.COMPLETED };
    }
  }
}

/** 节点与 run 一起记为 failed 并落盘。 */
async function failNode(
  run: Run,
  node: WorkflowNode,
  error: string,
  outputs: ArtifactOutputs,
): Promise<NodeOutcome> {
  markNodeFailed(run.state, node.id, error, outputs);
  await commitRunTransition(run, { status: RunStatus.FAILED });
  return { nodeStatus: NodeStatus.FAILED, error };
}

/** 没有待执行节点时收尾：只要有任一节点失败，整个 run 记为 failed，否则 completed。 */
export async function settleRun(run: Run): Promise<RunFinished> {
  const { workflow, state } = run;
  assertWorkflowSettled(workflow, state);
  const hasFailed = workflow.nodes.some(
    (node) => nodeState(state, node.id).status === NodeStatus.FAILED,
  );
  await commitRunTransition(run, { status: hasFailed ? RunStatus.FAILED : RunStatus.COMPLETED });
  return finalResult(state);
}

/** 派发前失败（如输入引用无法解析）：节点与 run 都记为 failed，不进入 running。 */
async function failDispatch(
  run: Run,
  node: WorkflowNode,
  error: string,
): Promise<ReportFailure> {
  markNodeFailed(run.state, node.id, error, {});
  await commitRunTransition(run, { status: RunStatus.FAILED });
  return failureResult(run, node, error);
}

/** 组装写入 context.yaml 的内容；输出目录位置由 state/layout 决定。 */
function nodeContext(
  env: EngineEnv,
  run: Run,
  node: WorkflowNode,
  inputs: JsonObject,
): NodeContext {
  const { workflow, state, dir } = run;
  return {
    run_id: state.run_id,
    workflow: workflow.id,
    ...(workflow.description !== undefined
      ? { workflow_description: workflow.description }
      : {}),
    node: {
      id: node.id,
      ...(node.name !== undefined ? { name: node.name } : {}),
      skill: node.skill,
    },
    workspace_root: env.workspaceRoot,
    output_directory: nodePaths(dir, node.id).outputDir,
    inputs,
    outputs: node.outputs,
    branches: node.branch ? Object.keys(node.branch) : [],
  };
}
