import { NodeStatus, isNodeUnfinished } from "../domain.js";
import { type RunState, nodeState } from "../state/schema.js";
import { type NodeChange, applyTransition } from "../state/transitions.js";
import {
  type IncomingEdge,
  incomingEdges,
  nodeById,
  successorEdges,
} from "../workflow/graph.js";
import type { Workflow, WorkflowNode } from "../workflow/schema.js";

/**
 * 调度：根据控制图和节点状态决定「下一个执行谁」。
 * 这里只读状态，不写状态；分支完成后的 skip 级联只返回变更，由调用方提交。
 */

enum EdgeStatus {
  LIVE = "live",
  DEAD = "dead",
  PENDING = "pending",
}

enum NodeReadiness {
  EXECUTE = "execute",
  WAIT = "wait",
  SKIP = "skip",
}

/** 工作流唯一入口节点；图加载时已校验恰好一个。 */
export function entryNode(workflow: Workflow): WorkflowNode {
  const entry = workflow.nodes.find(
    (node) => incomingEdges(workflow, node.id).length === 0,
  );
  if (!entry) throw new Error("Workflow control graph has no entry node");
  return entry;
}

/**
 * 从刚完成的节点直接推进到它选中的后继；终点节点返回 undefined。
 *
 * 单入口、单当前节点的工作流里，选中的后继必须直接进入 execute。出现 wait / skip
 * 说明跳过传播、控制流或持久化状态已经损坏，属于不变量错误，不是另一种合法路径。
 */
export function nextNodeAfter(
  workflow: Workflow,
  state: RunState,
  node: WorkflowNode,
): WorkflowNode | undefined {
  if (nodeState(state, node.id).status !== NodeStatus.COMPLETED) {
    throw new Error(`Cannot resolve a successor for node "${node.id}" before it is completed`);
  }

  const candidate = selectedSuccessor(workflow, state, node);
  if (!candidate) return undefined;

  const candidateState = nodeState(state, candidate.id);
  if (candidateState.status !== NodeStatus.PENDING) {
    throw new Error(
      `Successor "${candidate.id}" of node "${node.id}" is already ${candidateState.status}`,
    );
  }

  const readiness = nodeReadiness(workflow, state, candidate);
  if (readiness === NodeReadiness.EXECUTE) return candidate;

  throw new Error(
    `Workflow state is inconsistent after node "${node.id}": successor "${candidate.id}" is ${
      readiness === NodeReadiness.WAIT ? "still waiting" : "skipped"
    }`,
  );
}

/**
 * 分支完成后，计算未选中分支上需要跳过的节点；只计算，不修改 `state`。
 * `state` 必须已经包含该分支节点的完成结果（含选中的分支键）。
 *
 * 只从未选中的分支入口开始做 skip 级联。一个节点只有在其全部入边都已确定为 dead 时
 * 才跳过；因此两条未选分支汇合时，较晚变成 dead 的那条路径会再次触发该汇合节点的判定。
 * 局部队列不需要扫描整张图。
 */
export function unselectedBranchSkips(
  workflow: Workflow,
  state: RunState,
  branchNode: WorkflowNode,
): NodeChange[] {
  if (!branchNode.branch) {
    throw new Error(`Node "${branchNode.id}" is not a branch node`);
  }

  const selected = selectedBranch(state, branchNode);
  const skipQueue: WorkflowNode[] = successorEdges(branchNode)
    .filter((edge) => edge.branchKey !== selected)
    .map((edge) => nodeById(workflow, edge.target));

  // 级联判定依赖前面已经跳过的节点，因此在局部推演状态上逐个应用。
  let working = state;
  const skips: NodeChange[] = [];
  for (let index = 0; index < skipQueue.length; index += 1) {
    const node = skipQueue[index];
    if (!node) continue;
    if (nodeState(working, node.id).status !== NodeStatus.PENDING) continue;
    if (nodeReadiness(workflow, working, node) !== NodeReadiness.SKIP) continue;

    const skip: NodeChange = { id: node.id, status: NodeStatus.SKIPPED };
    skips.push(skip);
    working = applyTransition(working, { nodes: [skip] });
    for (const edge of successorEdges(node)) {
      skipQueue.push(nodeById(workflow, edge.target));
    }
  }
  return skips;
}

/** 无节点可继续时，确认没有遗留的 pending / running / waiting 节点。 */
export function assertWorkflowSettled(workflow: Workflow, state: RunState): void {
  const unfinished = workflow.nodes
    .map((node) => ({ id: node.id, status: nodeState(state, node.id).status }))
    .filter(({ status }) => isNodeUnfinished(status))
    .map(({ id, status }) => `${id} (${status})`);

  if (unfinished.length > 0) {
    throw new Error(`Workflow cannot finish with unfinished nodes: ${unfinished.join(", ")}`);
  }
}

/** 只能重试位于选中路径上、且上游都已有定论的节点。 */
export function assertNodeCanRetry(
  workflow: Workflow,
  state: RunState,
  node: WorkflowNode,
): void {
  const readiness = nodeReadiness(workflow, state, node);
  if (nodeState(state, node.id).status === NodeStatus.SKIPPED || readiness === NodeReadiness.SKIP) {
    throw new Error(
      `Cannot retry node "${node.id}" because it is outside the selected branch; retry the branch decision node instead`,
    );
  }
  if (readiness === NodeReadiness.WAIT) {
    const unmet = [
      ...new Set(
        incomingEdges(workflow, node.id)
          .map((edge) => edge.source)
          .filter((source) => edgeStatus(state, { source }) === EdgeStatus.PENDING),
      ),
    ];
    throw new Error(
      `Cannot retry node "${node.id}" because dependencies are not completed: ${unmet.join(", ")}`,
    );
  }
}

/**
 * 边的死活只由源节点状态决定。分支选择没有被持久化成额外的边表，
 * 因而不存在 run.json 中节点状态与边状态不一致的问题。
 */
function edgeStatus(state: RunState, edge: IncomingEdge): EdgeStatus {
  const source = nodeState(state, edge.source);
  switch (source.status) {
    case NodeStatus.SKIPPED:
      return EdgeStatus.DEAD;
    case NodeStatus.COMPLETED:
      return edge.branchKey === undefined || source.branch === edge.branchKey
        ? EdgeStatus.LIVE
        : EdgeStatus.DEAD;
    case NodeStatus.PENDING:
    case NodeStatus.RUNNING:
    case NodeStatus.WAITING:
    case NodeStatus.FAILED:
      // 源节点尚未有定论（failed 时下游也还未确定），按未决处理：retry 依此报告依赖未完成。
      return EdgeStatus.PENDING;
  }
}

/**
 * 节点是否已经具备执行条件：
 * - 无入边：入口节点；
 * - 任一入边 pending：等待；
 * - 入边均已定：有 live 就执行，全部 dead 才跳过。
 */
function nodeReadiness(
  workflow: Workflow,
  state: RunState,
  node: WorkflowNode,
): NodeReadiness {
  const incoming = incomingEdges(workflow, node.id);
  if (incoming.length === 0) return NodeReadiness.EXECUTE;

  let anyLive = false;
  for (const edge of incoming) {
    const status = edgeStatus(state, edge);
    if (status === EdgeStatus.PENDING) return NodeReadiness.WAIT;
    if (status === EdgeStatus.LIVE) anyLive = true;
  }
  return anyLive ? NodeReadiness.EXECUTE : NodeReadiness.SKIP;
}

/**
 * 当前节点完成后唯一选中的后继：
 * next → 固定目标；branch → 本次上报分支键对应的目标；终点 → 无后继。
 */
function selectedSuccessor(
  workflow: Workflow,
  state: RunState,
  node: WorkflowNode,
): WorkflowNode | undefined {
  if (node.next !== undefined) return nodeById(workflow, node.next);

  if (node.branch) {
    const selected = selectedBranch(state, node);
    const target = node.branch[selected];
    if (!target) {
      throw new Error(`Unknown selected branch "${selected}" for node "${node.id}"`);
    }
    return nodeById(workflow, target);
  }

  // 终点节点：没有出边。
  return undefined;
}

function selectedBranch(state: RunState, branchNode: WorkflowNode): string {
  const selected = nodeState(state, branchNode.id).branch;
  if (!selected) {
    throw new Error(`Completed branch node "${branchNode.id}" has no selected branch`);
  }
  return selected;
}
