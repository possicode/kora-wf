import { findNode, nodesReachingEnd, reachableFromEntry, successorTargets } from "../../definition/graph.ts";
import { END, type Workflow, type WorkflowNode } from "../../definition/schema.ts";
import {
  CheckStage,
  type Diagnostic,
  DiagnosticCode,
  DiagnosticResult,
  type WorkflowCheck,
  nodePath,
} from "../../definition/check.ts";

/** 控制图的形态与连通性。 */

/** 节点 id 唯一。 */
export const uniqueNodeIds: WorkflowCheck = {
  stage: CheckStage.SHAPE,
  run(workflow) {
    const seen = new Set<string>();
    const diagnostics: Diagnostic[] = [];
    workflow.nodes.forEach((node, index) => {
      if (!seen.has(node.id)) {
        seen.add(node.id);
        return;
      }
      diagnostics.push(
        DiagnosticResult.error(DiagnosticCode.DUPLICATE_NODE_ID, `Duplicate node id: ${node.id}`, {
          node_id: node.id,
          path: `${nodePath(index)}.id`,
        }),
      );
    });
    return diagnostics;
  },
};

/** 出边目标是已声明的节点或 `$end`。 */
export const knownEdgeTargets: WorkflowCheck = {
  stage: CheckStage.SHAPE,
  run(workflow) {
    const diagnostics: Diagnostic[] = [];
    workflow.nodes.forEach((node, index) => {
      for (const target of successorTargets(node)) {
        if (target === END || findNode(workflow, target)) continue;
        diagnostics.push(
          DiagnosticResult.error(
            DiagnosticCode.UNKNOWN_TARGET,
            `Node "${node.id}" points to unknown node "${target}"`,
            { node_id: node.id, path: `${nodePath(index)}.${edgeField(node)}` },
          ),
        );
      }
    });
    return diagnostics;
  },
};

/**
 * 多个分支键指向同一目标只给 warning：图上看不出区别，结果全由 agent 的选择决定，
 * 编排时容易误以为是两条路。
 */
export const distinctBranchTargets: WorkflowCheck = {
  stage: CheckStage.SHAPE,
  run(workflow) {
    const diagnostics: Diagnostic[] = [];
    workflow.nodes.forEach((node, index) => {
      if (!node.branch) return;
      const targets = Object.values(node.branch);
      if (new Set(targets).size === targets.length) return;
      diagnostics.push(
        DiagnosticResult.warning(
          DiagnosticCode.DUPLICATE_BRANCH_TARGET,
          `Node "${node.id}" branches to the same target through more than one key; ` +
            "the result is decided by the agent's choice, not by the graph",
          { node_id: node.id, path: `${nodePath(index)}.branch` },
        ),
      );
    });
    return diagnostics;
  },
};

/** 所有节点从入口（第一个节点）可达。 */
export const reachableNodes: WorkflowCheck = {
  stage: CheckStage.CONNECTIVITY,
  run(workflow) {
    const reached = reachableFromEntry(workflow);
    return nodesWhere(workflow, (node) => !reached.has(node.id)).map(({ node, index }) =>
      DiagnosticResult.error(
        DiagnosticCode.UNREACHABLE_NODE,
        `Node is unreachable from the entry node: "${node.id}"`,
        { node_id: node.id, path: nodePath(index) },
      ),
    );
  },
};

/** 所有节点都能到达终点，排除只能空转的环。 */
export const nodesCanEnd: WorkflowCheck = {
  stage: CheckStage.CONNECTIVITY,
  run(workflow) {
    const reaching = nodesReachingEnd(workflow);
    return nodesWhere(workflow, (node) => !reaching.has(node.id)).map(({ node, index }) =>
      DiagnosticResult.error(
        DiagnosticCode.UNREACHABLE_END,
        `Node can never reach the end of the workflow: "${node.id}"`,
        { node_id: node.id, path: nodePath(index) },
      ),
    );
  },
};

export const graphChecks: readonly WorkflowCheck[] = [
  uniqueNodeIds,
  knownEdgeTargets,
  distinctBranchTargets,
  reachableNodes,
  nodesCanEnd,
];

function nodesWhere(
  workflow: Workflow,
  predicate: (node: WorkflowNode) => boolean,
): Array<{ node: WorkflowNode; index: number }> {
  return workflow.nodes
    .map((node, index) => ({ node, index }))
    .filter(({ node }) => predicate(node));
}

function edgeField(node: WorkflowNode): string {
  return node.next !== undefined ? "next" : "branch";
}
