import {
  headStep,
  latestCompleted,
  latestStep,
  pendingQuestion,
  runStatus,
  visitCount,
  type RunState,
  type Workflow,
} from "@possicode/kora-wf-engine";
import type { NodeState, RunSummary } from "@possicode/kora-wf-board-contract";

/**
 * 把 engine 的派生结果投影成页面需要的形状。只读、纯函数。
 *
 * 规则本身只有一份，在 engine/src/run/query.ts：
 * - 有效时间线 = 去掉带 superseded_by 的 step；head = 有效时间线最后一个 step；
 * - run 状态由 head 决定，节点状态由该节点在有效时间线上最近一次 step 决定。
 * 这里不再重复实现，只做形状转换。
 */

export function summarize(state: RunState): RunSummary {
  const head = headStep(state);
  return {
    run_id: state.run_id,
    title: state.title,
    workflow_id: state.workflow_id,
    status: runStatus(state),
    current_node: head.node,
    created_at: state.created_at,
  };
}

/** 每个节点的状态；不在时间线上的节点为 idle。 */
export function nodeStates(workflow: Workflow, state: RunState): Record<string, NodeState> {
  const nodes: Record<string, NodeState> = {};
  for (const node of workflow.nodes) {
    const latest = latestStep(state, node.id);
    const visited: NodeState = {
      status: latest?.status ?? "idle",
      visits: visitCount(state, node.id),
      outputs: latestCompleted(state, node.id)?.outputs ?? {},
    };
    if (latest?.status === "waiting") visited.question = pendingQuestion(latest);
    if (latest?.status === "failed" && latest.error !== undefined) visited.error = latest.error;
    if (latest?.status === "completed" && latest.branch !== undefined) {
      visited.branch = latest.branch;
    }
    nodes[node.id] = visited;
  }
  return nodes;
}
