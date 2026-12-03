import type {
  NodeState,
  RunStatus,
  RunSummary,
  Step,
  WorkflowDefinition,
} from "../contract.ts";
import { BoardError } from "../errors.ts";
import { RUN_RES_CODE } from "../response-codes.ts";
import type { RunState } from "./schema.ts";

/**
 * 从时间线派生的全部量。只读、纯函数，签名里没有路径与 fs。
 * 规则对应 engine/src/run/query.ts：
 * - 有效时间线 = 去掉带 superseded_by 的 step；head = 有效时间线最后一个 step；
 * - run 状态由 head 决定，节点状态由该节点在有效时间线上最近一次 step 决定。
 */

export function summarize(state: RunState): RunSummary {
  const head = headStep(state);
  return {
    run_id: state.run_id,
    workflow_id: state.workflow_id,
    status: runStatus(head),
    current_node: head.node,
    created_at: state.created_at,
  };
}

/** 每个节点的状态；不在时间线上的节点为 idle。 */
export function nodeStates(
  workflow: WorkflowDefinition,
  steps: readonly Step[],
): Record<string, NodeState> {
  const active = activeSteps(steps);
  const nodes: Record<string, NodeState> = {};
  for (const node of workflow.nodes) {
    const visits = active.filter((step) => step.node === node.id);
    const latest = visits.at(-1);
    const state: NodeState = {
      status: latest?.status ?? "idle",
      visits: visits.length,
      outputs: visits.findLast((step) => step.status === "completed")?.outputs ?? {},
    };
    if (latest?.status === "waiting") state.question = latest.interactions.at(-1)?.question ?? "";
    if (latest?.status === "failed" && latest.error !== undefined) state.error = latest.error;
    if (latest?.status === "completed" && latest.branch !== undefined) state.branch = latest.branch;
    nodes[node.id] = state;
  }
  return nodes;
}

function activeSteps(steps: readonly Step[]): Step[] {
  return steps.filter((step) => step.superseded_by === undefined);
}

/** 有效时间线最后一个 step；没有有效 step 时 run.json 不可信。 */
function headStep(state: RunState): Step {
  const head = activeSteps(state.steps).at(-1);
  if (!head) {
    throw new BoardError(RUN_RES_CODE.FIND_RUN_DETAIL.STATE_INVALID, `${state.run_id} has no active steps`);
  }
  return head;
}

function runStatus(head: Step): RunStatus {
  switch (head.status) {
    case "running":
    case "waiting":
      return "active";
    case "completed":
      return "succeeded";
    case "failed":
      return "failed";
  }
}
