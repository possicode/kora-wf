import { findNode } from "../definition/graph.js";
import { END, type Workflow, type WorkflowNode } from "../definition/schema.js";

/**
 * 调度：节点完成后的下一个节点。next → 固定目标；branch → 选中分支的目标；
 * 无出边或目标为 $end → undefined，表示 run 结束。
 * 调用方保证分支节点带着已声明的分支键。
 */
export function successorOf(
  workflow: Workflow,
  node: WorkflowNode,
  branch: string | undefined,
): WorkflowNode | undefined {
  const target = node.next ?? (node.branch ? branchTarget(node, branch) : END);
  if (target === END) return undefined;

  const successor = findNode(workflow, target);
  if (!successor) throw new Error(`Node "${node.id}" points to unknown node "${target}"`);
  return successor;
}

function branchTarget(node: WorkflowNode, branch: string | undefined): string {
  const target = branch === undefined ? undefined : node.branch?.[branch];
  if (target === undefined) {
    throw new Error(`Branch node "${node.id}" has no target for branch "${branch ?? ""}"`);
  }
  return target;
}
