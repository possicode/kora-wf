import { nodeState } from "../state.js";
import {
  type RunState,
  type Workflow,
  type WorkflowNode,
} from "../types.js";
import {
  type IncomingEdge,
  incomingEdges,
  topologicalNodes,
} from "../workflow/graph.js";

/**
 * 选出 continue 要执行的节点：优先沿用 run.json 中未完成的当前节点（保证中断后可续跑），
 * 否则按拓扑顺序取第一个入边已就绪的未完成节点。
 */
export function nodeToExecute(
  workflow: Workflow,
  state: RunState,
): WorkflowNode | undefined {
  if (state.current_node_id) {
    const node = workflow.nodes.find(
      (candidate) => candidate.id === state.current_node_id,
    );
    if (!node) throw new Error(`Run state has no node: ${state.current_node_id}`);
    if (isUnfinished(state, node.id)) return node;
  }

  return nextExecutableNode(workflow, state);
}

/** completed / failed / skipped 视为已结束。 */
function isUnfinished(state: RunState, nodeId: string): boolean {
  const status = nodeState(state, nodeId).status;
  return status !== "completed" && status !== "failed" && status !== "skipped";
}

type EdgeStatus = "live" | "dead" | "pending";

/**
 * 边死活是源节点状态的纯函数（不持久化）：
 * 源 skipped → dead；源 completed 时 next 恒 live、branch 命中所选分支键 live 否则 dead；
 * 其它（pending/running/waiting/failed）→ pending。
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

type NodeDisposition =
  | { kind: "execute" }
  | { kind: "wait" }
  | { kind: "skip" };

/**
 * 入边就绪规则（同时覆盖分支汇合与并行汇合）：
 * 无入边 → execute（起始节点）；任一入边 pending → wait；
 * 否则全部已定，任一 live → execute，全部 dead → skip。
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
 * 按拓扑序将处置为 skip 的 pending 节点标记为 skipped。
 * 源节点先于目标处理，被跳过节点的出边随即变 dead，下游自然被判 skip，单遍即可完成级联。
 */
export function sweepSkippedNodes(workflow: Workflow, state: RunState): void {
  for (const node of topologicalNodes(workflow)) {
    if (nodeState(state, node.id).status !== "pending") continue;
    if (nodeDisposition(workflow, state, node).kind === "skip") {
      markNodeSkipped(state, node.id);
    }
  }
}

/** 只选择可执行节点；分支跳过的状态传播由 sweepSkippedNodes 统一完成。 */
export function nextExecutableNode(
  workflow: Workflow,
  state: RunState,
): WorkflowNode | undefined {
  for (const node of topologicalNodes(workflow)) {
    if (nodeState(state, node.id).status !== "pending") continue;
    if (nodeDisposition(workflow, state, node).kind === "execute") return node;
  }
  return undefined;
}

export function assertNodeCanRerun(
  workflow: Workflow,
  state: RunState,
  node: WorkflowNode,
): void {
  const disposition = nodeDisposition(workflow, state, node);
  if (disposition.kind === "skip") {
    throw new Error(
      `Cannot rerun node "${node.id}" because it is outside the selected branch`,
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
      `Cannot rerun node "${node.id}" because dependencies are not completed: ${unmet.join(", ")}`,
    );
  }
}
