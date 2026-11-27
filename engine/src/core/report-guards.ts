import { NodeStatus } from "../domain.js";
import type { AdvanceInput } from "../protocol.js";
import { nodeState } from "../state/schema.js";
import { nodeById } from "../workflow/graph.js";
import type { WorkflowNode } from "../workflow/schema.js";
import type { Run } from "./run.js";

/**
 * agent 上报（NodeReport）落盘前的校验：找到正在等结果的节点、确认回执没有过期、分支键已声明。
 * 这里只读不写；真正应用上报的是 dispatch.ts 的 recordNodeReport。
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

/** 分支节点完成时必须选择一个已声明的分支键，返回该键；只在分支节点上调用。 */
export function requireBranch(node: WorkflowNode, branch: string | undefined): string {
  const branches = node.branch ?? {};
  const keys = Object.keys(branches).join(", ");
  if (!branch) {
    throw new Error(`Node "${node.id}" must report a branch; use one of ${keys}`);
  }
  if (!Object.hasOwn(branches, branch)) {
    throw new Error(`Unknown branch "${branch}" for node "${node.id}"; use one of ${keys}`);
  }
  return branch;
}
