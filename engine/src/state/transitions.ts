import { NodeStatus } from "../domain.js";
import {
  type ArtifactOutputs,
  type NodeRunState,
  type RunState,
  nodeState,
} from "./schema.js";
import { type StoredRun, writeRun } from "./store.js";

/**
 * run.json 的唯一写入口。
 *
 * - 一次迁移用数据描述（{@link Transition}）：若干节点变更 + 可选的 run 级变更；
 * - {@link applyTransition} 是纯函数，返回新状态、不修改入参，可用于预演（例如先算出
 *   分支完成后的状态，再据此决定哪些节点要跳过）；
 * - {@link commitTransition} 是唯一的落盘方式：先算出新状态并写盘，成功后才替换
 *   `run.state`，因此不会出现「内存已改、磁盘未写」的半成品状态，也不存在只改不写的调用。
 *
 * 节点每次迁移都整体替换节点状态对象，因此每种状态携带哪些字段在这里一眼可见，
 * 也不会遗留上一个状态的字段。
 */

/** 单个节点的状态变更。 */
export type NodeChange =
  /** 开始（或重新开始）一次执行：attempt +1，记录开始时间。 */
  | { id: string; status: NodeStatus.RUNNING; keepOutputs: boolean }
  /** 暂停等待用户回答；保留已经产出的部分产物。 */
  | { id: string; status: NodeStatus.WAITING; question: string; outputs: ArtifactOutputs }
  /** 失败；保留已经产出的部分产物供排查。 */
  | { id: string; status: NodeStatus.FAILED; error: string; outputs: ArtifactOutputs }
  /** 完成；分支节点同时记录选中的分支键。 */
  | { id: string; status: NodeStatus.COMPLETED; outputs: ArtifactOutputs; branch?: string }
  /** 位于未选中的分支上，不会执行。 */
  | { id: string; status: NodeStatus.SKIPPED }
  /** 重试时恢复为未执行；attempt 作为累计执行次数保留。 */
  | { id: string; status: NodeStatus.PENDING };

/** run 级变更。 */
export interface RunChange {
  status: RunState["status"];
  /**
   * 交接目标：下一个节点，或仍在进行中的同一个节点。
   * 缺省表示没有节点在跑（只有终态会这样写）。
   * 节点之间交接时直接覆盖，不存在「先置空、再赋值」的中间态。
   */
  currentNodeId?: string;
  /** 是否产生了对外的新动作（execute_node / request_input）；是则递增 revision。 */
  bumpRevision?: boolean;
}

/**
 * 一次原子迁移。节点变更按顺序应用；省略 `run` 表示 run 级字段不变
 * （例如节点完成、但下一个节点尚未交接）。
 */
export interface Transition {
  nodes?: readonly NodeChange[];
  run?: RunChange;
}

/** 应用迁移并落盘；写盘成功后才替换 `run.state`。 */
export async function commitTransition(run: StoredRun, transition: Transition): Promise<void> {
  const state = applyTransition(run.state, transition);
  await writeRun({ ...run, state });
  run.state = state;
}

/** 纯函数：返回应用迁移后的新状态，不修改 `state`。 */
export function applyTransition(state: RunState, transition: Transition): RunState {
  const nodes = { ...state.nodes };
  const draft: RunState = { ...state, nodes };
  for (const change of transition.nodes ?? []) {
    nodes[change.id] = nextNodeState(draft, change);
  }
  return transition.run ? withRunChange(draft, transition.run) : draft;
}

function withRunChange(state: RunState, change: RunChange): RunState {
  const { current_node_id: _previous, ...rest } = state;
  return {
    ...rest,
    status: change.status,
    revision: change.bumpRevision ? state.revision + 1 : state.revision,
    ...(change.currentNodeId !== undefined ? { current_node_id: change.currentNodeId } : {}),
  };
}

function nextNodeState(state: RunState, change: NodeChange): NodeRunState {
  switch (change.status) {
    case NodeStatus.RUNNING: {
      const previous = nodeState(state, change.id);
      return {
        status: NodeStatus.RUNNING,
        attempt: previous.attempt + 1,
        started_at: now(),
        outputs: change.keepOutputs ? previous.outputs : {},
      };
    }
    case NodeStatus.WAITING:
      return {
        ...sameAttempt(state, change.id),
        status: NodeStatus.WAITING,
        outputs: change.outputs,
        question: change.question,
      };
    case NodeStatus.FAILED:
      return {
        ...sameAttempt(state, change.id),
        status: NodeStatus.FAILED,
        finished_at: now(),
        outputs: change.outputs,
        error: change.error,
      };
    case NodeStatus.COMPLETED:
      return {
        ...sameAttempt(state, change.id),
        status: NodeStatus.COMPLETED,
        finished_at: now(),
        outputs: change.outputs,
        ...(change.branch ? { branch: change.branch } : {}),
      };
    case NodeStatus.SKIPPED:
    case NodeStatus.PENDING:
      return { status: change.status, attempt: nodeState(state, change.id).attempt, outputs: {} };
  }
}

/** 同一次执行内的状态变化（running → waiting / failed / completed）沿用 attempt 与开始时间。 */
function sameAttempt(
  state: RunState,
  nodeId: string,
): Pick<NodeRunState, "attempt" | "started_at"> {
  const { attempt, started_at } = nodeState(state, nodeId);
  return started_at ? { attempt, started_at } : { attempt };
}

function now(): string {
  return new Date().toISOString();
}
