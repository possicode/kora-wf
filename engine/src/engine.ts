import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import {
  createRunState,
  nodeState,
  runDirectory,
  saveRunState,
} from "./state.js";
import type { EngineResult } from "./types.js";
import {
  WORKFLOW_DIRECTORY_LABEL,
  listWorkflows,
  loadWorkflow,
  resolveWorkflowParams,
} from "./workflow.js";
import { downstreamNodes } from "./workflow/graph.js";
import type {
  AdvanceOptions,
  RetryOptions,
  RunOptions,
  StartOptions,
} from "./runtime/contracts.js";
import {
  prepareNode,
  recordNodeReport,
  settleTerminal,
} from "./runtime/execution.js";
import { parseReport, guardAgainstStaleReport } from "./runtime/reports.js";
import {
  failureResult,
  finalResult,
  replayWaiting,
  waitingResult,
} from "./runtime/results.js";
import { assertRecordedArtifacts, loadRun } from "./runtime/run.js";
import {
  assertNodeCanRetry,
  entryNode,
  nextNodeAfter,
  nodeToContinue,
} from "./runtime/scheduling.js";

export type {
  AdvanceOptions,
  RetryOptions,
  RunOptions,
  StartOptions,
} from "./runtime/contracts.js";

/**
 * 引擎职责：节点内容由 agent 执行，引擎只负责节点顺序、run 状态持久化和产物校验。
 *
 * 一次 run 的主循环：
 * 1. `start` / `continue` / `retry` 返回 `execute_node`，给出节点、revision、context.yaml 和输出目录；
 * 2. agent 执行完用 `advance` 上报结果；
 * 3. 引擎判定成功/失败/等待，再推进下一节点。
 *
 * 全部状态写在 `~/.kora-wf/workflow/runs/<run_id>/run.json`，revision 用于拒绝过期上报。
 * 本文件只保留公开命令的编排，执行细节位于 `runtime/`。
 */

/** 列出所有可用工作流，供 agent 让用户挑选后再 start。 */
export async function chooseWorkflow(skillRoot: string): Promise<EngineResult> {
  const workflows = await listWorkflows(skillRoot);
  if (workflows.length === 0) {
    throw new Error(`No workflows found under ${WORKFLOW_DIRECTORY_LABEL}/`);
  }

  return {
    action: "choose_workflow",
    workflows,
  };
}

/**
 * 新开一个 run：加载并校验工作流、解析参数默认值、写入初始状态，
 * 然后直接推进到第一个可执行节点。
 */
export async function startRun(options: StartOptions): Promise<EngineResult> {
  const { workflow, digest } = await loadWorkflow(
    options.skillRoot,
    options.workflowName,
  );
  const params = resolveWorkflowParams(workflow, options.params);
  const state = createRunState(workflow, digest, params);
  const runDir = runDirectory(state.run_id);

  await mkdir(runDir, { recursive: true });
  await saveRunState(runDir, state);

  // start 一定从唯一入口节点开始，不存在"无节点可执行"的收尾情况。
  const node = entryNode(workflow);
  return prepareNode({
    workflow,
    node,
    state,
    runDir,
    workspaceRoot: options.workspaceRoot,
  });
}

/**
 * 继续一个已有 run：终态直接返回结论；等待中的节点重放问题；
 * 否则接着执行未完成的节点。
 */
export async function continueRun(options: RunOptions): Promise<EngineResult> {
  const { workflow, state, runDir } = await loadRun(options);

  if (state.status === "completed" || state.status === "failed") {
    return finalResult(state);
  }

  // 节点在等待用户输入时没有新状态可推进，原样重放问题（revision 不变）。
  if (
    state.current_node_id &&
    nodeState(state, state.current_node_id).status === "waiting"
  ) {
    return replayWaiting(workflow, state, runDir);
  }

  const node = nodeToContinue(workflow, state);
  if (!node) return settleTerminal(workflow, state, runDir);

  // 返回 execute_node 之前先核对历史产物，防止被手工删改后把失效路径交给下游节点。
  await assertRecordedArtifacts(state);

  return prepareNode({
    workflow,
    node,
    state,
    runDir,
    workspaceRoot: options.workspaceRoot,
    keepArtifacts: true,
  });
}

/**
 * 从指定节点重试：保留上游结果，清除目标节点及全部下游节点的状态和产物。
 * 目标节点可以是任意生命周期状态；attempt 作为累计执行次数保留。
 */
export async function retryRun(options: RetryOptions): Promise<EngineResult> {
  const { workflow, state, runDir } = await loadRun(options);
  const node = workflow.nodes.find(
    (candidate) => candidate.id === options.node,
  );
  if (!node) throw new Error(`Unknown node: ${options.node}`);

  if (nodeState(state, node.id).status === "skipped") {
    throw new Error(
      `Cannot retry node "${node.id}" because it is outside the selected branch; retry the branch decision node instead`,
    );
  }
  assertNodeCanRetry(workflow, state, node);

  const affected = [node, ...downstreamNodes(workflow, node.id)];
  const affectedIds = new Set(affected.map((candidate) => candidate.id));

  // 目标节点和下游即将被重新生成，旧产物缺失不阻止重试；上游仍必须是完整可用的。
  await assertRecordedArtifacts(state, affectedIds);

  for (const candidate of affected) {
    const current = nodeState(state, candidate.id);
    current.status = "pending";
    current.outputs = {};
    delete current.started_at;
    delete current.finished_at;
    delete current.question;
    delete current.error;
    delete current.branch;
    await rm(path.join(runDir, "nodes", candidate.id), {
      recursive: true,
      force: true,
    });
  }

  // 交接由 prepareNode 一次写入（status / current_node_id / revision），此处不预置空值。
  return prepareNode({
    workflow,
    node,
    state,
    runDir,
    workspaceRoot: options.workspaceRoot,
    keepArtifacts: false,
  });
}

/**
 * 提交当前节点的执行结果：先校验上报合法且未过期，再按 completed/waiting/failed 落盘。
 * completed 时直接沿当前节点选中的出边推进，不再重新扫描整张控制图。
 */
export async function advanceRun(
  options: AdvanceOptions,
): Promise<EngineResult> {
  const { workflow, state, runDir } = await loadRun(options);

  if (state.status === "completed" || state.status === "failed") {
    return finalResult(state);
  }

  const nodeId = state.current_node_id;
  if (!nodeId) throw new Error(`Run "${state.run_id}" has no node in progress`);
  const node = workflow.nodes.find((candidate) => candidate.id === nodeId);
  if (!node) throw new Error(`Unknown node: ${nodeId}`);

  // current_node_id 只在交接瞬间可能短暂指向已完成的节点（节点结果已落盘、下一个还没接上），
  // 这类回执属于重复上报，交由 continue 继续推进。
  const nodeStatus = nodeState(state, nodeId).status;
  if (nodeStatus !== "running" && nodeStatus !== "waiting") {
    throw new Error(
      `Run "${state.run_id}" has no node in progress: "${nodeId}" is already ${nodeStatus}`,
    );
  }

  const report = parseReport(options, node);
  guardAgainstStaleReport(state, nodeId, options);

  const outcome = await recordNodeReport({
    workflow,
    node,
    report,
    state,
    runDir,
  });

  switch (outcome.nodeStatus) {
    case "waiting":
      return waitingResult(state, node, runDir);
    case "failed":
      return failureResult(state, node, outcome.error);
    case "completed": {
      // 沿选中的出边找直接后继，没有后继就收尾整条 run。
      const nextNode = nextNodeAfter(workflow, state, node);
      if (!nextNode) return settleTerminal(workflow, state, runDir);

      return prepareNode({
        workflow,
        node: nextNode,
        state,
        runDir,
        workspaceRoot: options.workspaceRoot,
      });
    }
  }
}
