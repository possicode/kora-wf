import { nodeState } from "../state.js";
import {
  type RunState,
  type Workflow,
  type WorkflowNode,
} from "../types.js";
import {
  type IncomingEdge,
  incomingEdges,
  successorEdges,
} from "../workflow/graph.js";

type EdgeStatus = "live" | "dead" | "pending";
type NodeDisposition =
  | { kind: "execute" }
  | { kind: "wait" }
  | { kind: "skip" };

function nodeById(workflow: Workflow, nodeId: string): WorkflowNode {
  const node = workflow.nodes.find((candidate) => candidate.id === nodeId);
  if (!node) throw new Error(`Unknown node: ${nodeId}`);
  return node;
}

/**
 * 边的死活只由源节点状态决定。分支选择没有被持久化成额外的边表，
 * 因而不存在 run.json 中节点状态与边状态不一致的问题。
 */
function edgeStatus(state: RunState, edge: IncomingEdge): EdgeStatus {
  const source = nodeState(state, edge.source);
  if (source.status === "skipped") return "dead";
  if (source.status === "completed") {
    if (edge.branchKey === undefined) return "live";
    return source.branch === edge.branchKey ? "live" : "dead";
  }
  return "pending";
}

/**
 * 节点是否已经具备执行条件：
 * - 无入边：入口节点；
 * - 任一入边 pending：等待；
 * - 入边均已定：有 live 就执行，全部 dead 才跳过。
 */
function nodeDisposition(
  workflow: Workflow,
  state: RunState,
  node: WorkflowNode,
): NodeDisposition {
  const incoming = incomingEdges(workflow, node.id);
  if (incoming.length === 0) return { kind: "execute" };

  let anyLive = false;
  for (const edge of incoming) {
    const status = edgeStatus(state, edge);
    if (status === "pending") return { kind: "wait" };
    if (status === "live") anyLive = true;
  }
  return anyLive ? { kind: "execute" } : { kind: "skip" };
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
  if (!node.branch) return undefined;

  const selected = nodeState(state, node.id).branch;
  if (!selected) {
    throw new Error(`Completed branch node "${node.id}" has no selected branch`);
  }
  const target = node.branch[selected];
  if (!target) {
    throw new Error(`Unknown selected branch "${selected}" for node "${node.id}"`);
  }
  return nodeById(workflow, target);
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
 * 从刚完成的节点直接推进。
 *
 * 单入口、单当前节点的工作流里，选中的后继必须直接进入 execute。出现 wait / skip
 * 说明跳过传播、控制流或持久化状态已经损坏，属于不变量错误，不是另一种合法路径。
 */
export function nextNodeAfter(
  workflow: Workflow,
  state: RunState,
  node: WorkflowNode,
): WorkflowNode | undefined {
  if (nodeState(state, node.id).status !== "completed") {
    throw new Error(`Cannot resolve a successor for node "${node.id}" before it is completed`);
  }

  const candidate = selectedSuccessor(workflow, state, node);
  if (!candidate) return undefined;

  const candidateState = nodeState(state, candidate.id);
  if (candidateState.status !== "pending") {
    throw new Error(
      `Successor "${candidate.id}" of node "${node.id}" is already ${candidateState.status}`,
    );
  }

  const disposition = nodeDisposition(workflow, state, candidate);
  if (disposition.kind === "execute") return candidate;

  if (disposition.kind === "wait") {
    throw new Error(
      `Workflow state is inconsistent after node "${node.id}": successor "${candidate.id}" is still waiting`,
    );
  }

  throw new Error(
    `Workflow state is inconsistent after node "${node.id}": successor "${candidate.id}" is skipped`,
  );
}

/**
 * continue 的目标：
 * - running / waiting / pending：继续或重放同一个节点；
 * - completed：从这个已完成节点直接解析后继；
 * - 没有当前节点：从第一个入口开始。
 */
export function nodeToContinue(
  workflow: Workflow,
  state: RunState,
): WorkflowNode | undefined {
  if (!state.current_node_id) return entryNode(workflow);

  const node = nodeById(workflow, state.current_node_id);
  const status = nodeState(state, node.id).status;
  if (status === "completed") return nextNodeAfter(workflow, state, node);
  if (status === "pending" || status === "running" || status === "waiting") {
    return node;
  }
  if (status === "skipped") {
    throw new Error(`Current node "${node.id}" cannot be skipped`);
  }
  return undefined;
}

function markNodeSkipped(state: RunState, nodeId: string): void {
  const node = nodeState(state, nodeId);
  node.status = "skipped";
  node.outputs = {};
  delete node.started_at;
  delete node.finished_at;
  delete node.question;
  delete node.error;
  delete node.branch;
}

/**
 * 分支完成后，只从未选中的分支入口开始做 skip 级联。
 *
 * 一个节点只有在其全部入边都已确定为 dead 时才跳过；因此两条未选分支汇合时，
 * 较晚变成 dead 的那条路径会再次触发该汇合节点的判定。局部队列不需要扫描整张图。
 */
export function skipUnselectedBranches(
  workflow: Workflow,
  state: RunState,
  branchNode: WorkflowNode,
): void {
  if (!branchNode.branch) return;

  const selected = nodeState(state, branchNode.id).branch;
  if (!selected) {
    throw new Error(`Completed branch node "${branchNode.id}" has no selected branch`);
  }

  const skipQueue: WorkflowNode[] = successorEdges(branchNode)
    .filter((edge) => edge.branchKey !== selected)
    .map((edge) => nodeById(workflow, edge.target));

  for (let index = 0; index < skipQueue.length; index += 1) {
    const node = skipQueue[index];
    if (!node) continue;
    if (nodeState(state, node.id).status !== "pending") continue;
    if (nodeDisposition(workflow, state, node).kind !== "skip") continue;

    markNodeSkipped(state, node.id);
    for (const edge of successorEdges(node)) {
      skipQueue.push(nodeById(workflow, edge.target));
    }
  }
}

/** 无节点可继续时，确认没有遗留的 pending / running / waiting 节点。 */
export function assertWorkflowSettled(workflow: Workflow, state: RunState): void {
  const unfinished = workflow.nodes
    .filter((node) => {
      const status = nodeState(state, node.id).status;
      return status === "pending" || status === "running" || status === "waiting";
    })
    .map((node) => `${node.id} (${nodeState(state, node.id).status})`);

  if (unfinished.length > 0) {
    throw new Error(`Workflow cannot finish with unfinished nodes: ${unfinished.join(", ")}`);
  }
}

export function assertNodeCanRetry(
  workflow: Workflow,
  state: RunState,
  node: WorkflowNode,
): void {
  const disposition = nodeDisposition(workflow, state, node);
  if (disposition.kind === "skip") {
    throw new Error(
      `Cannot retry node "${node.id}" because it is outside the selected branch`,
    );
  }
  if (disposition.kind === "wait") {
    const unmet = [
      ...new Set(
        incomingEdges(workflow, node.id)
          .map((edge) => edge.source)
          .filter((source) => {
            const status = nodeState(state, source).status;
            return status !== "completed" && status !== "skipped";
          }),
      ),
    ];
    throw new Error(
      `Cannot retry node "${node.id}" because dependencies are not completed: ${unmet.join(", ")}`,
    );
  }
}
