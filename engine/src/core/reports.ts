import { NodeStatus } from "../domain.js";
import type { AdvanceInput, NodeReport } from "../protocol.js";
import { nodeState } from "../state/schema.js";
import type { Run } from "../state/store.js";
import { nodeById } from "../workflow/graph.js";
import type { WorkflowNode } from "../workflow/schema.js";

/**
 * advance 的入口校验：找到正在等结果的节点，并确认这份回执针对的正是它。
 *
 * 上报只对调用方拿到的那一次节点和 revision 有效：防止过期会话把答案写到已经推进的节点上，
 * 或写到同一节点更早的等待轮次里。
 */
export function nodeAwaitingReport(run: Run, input: AdvanceInput): WorkflowNode {
  const { state } = run;
  const nodeId = state.current_node_id;
  if (!nodeId) throw new Error(`Run "${state.run_id}" has no node in progress`);
  const node = nodeById(run.workflow, nodeId);

  // current_node_id 只在交接瞬间可能短暂指向已完成的节点（节点结果已落盘、下一个还没接上），
  // 这类回执属于重复上报，交由 continue 继续推进。
  const status = nodeState(state, nodeId).status;
  if (status !== NodeStatus.RUNNING && status !== NodeStatus.WAITING) {
    throw new Error(
      `Run "${state.run_id}" has no node in progress: "${nodeId}" is already ${status}`,
    );
  }

  if (!input.node) {
    throw new Error(`Missing --node for run "${state.run_id}"; current node is "${nodeId}"`);
  }
  if (input.node !== nodeId) {
    throw new Error(
      `Stale report for run "${state.run_id}": current node is "${nodeId}", got "${input.node}"`,
    );
  }
  if (input.revision === undefined) {
    throw new Error(
      `Missing --revision for run "${state.run_id}"; current revision is ${state.revision}`,
    );
  }
  if (input.revision !== state.revision) {
    throw new Error(
      `Stale report for run "${state.run_id}": current revision is ${state.revision}, got ${input.revision}`,
    );
  }

  return node;
}

/** 分支节点完成时必须选择且只能选择一个已声明的分支键；非分支节点不能选分支。 */
export function assertReportFitsNode(node: WorkflowNode, report: NodeReport): void {
  if (report.status !== NodeStatus.COMPLETED) return;

  if (!node.branch) {
    if (report.branch) throw new Error(`Node "${node.id}" does not declare branches`);
    return;
  }

  const keys = Object.keys(node.branch).join(", ");
  if (!report.branch) {
    throw new Error(`Node "${node.id}" must report a branch; use one of ${keys}`);
  }
  if (!Object.hasOwn(node.branch, report.branch)) {
    throw new Error(
      `Unknown branch "${report.branch}" for node "${node.id}"; use one of ${keys}`,
    );
  }
}
