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
 * - 节点级迁移（markNode*）只改内存，每次整体替换节点状态对象，
 *   因此每种状态携带哪些字段在函数里一眼可见，也不会遗留上一个状态的字段；
 * - 落盘只有两种方式：
 *   - commitRunTransition：同时改 run 级字段（status / current_node_id / revision）；
 *   - commitNodeChanges：run 级字段不变，只把节点级修改写入。
 */

// ─── 落盘 ───────────────────────────────────────────────────────────────────

export interface RunTransition {
  status: RunState["status"];
  /**
   * 交接目标：下一个节点，或仍在进行中的同一个节点。
   * 缺省表示没有节点在跑（只有终态会这样写）。
   */
  currentNodeId?: string;
  /** 是否产生了对外的新动作（execute_node / request_input）；是则递增 revision。 */
  bumpRevision?: boolean;
}

/**
 * 应用 run 级迁移并落盘：
 * - 节点之间交接时直接覆盖 `current_node_id`，不存在「先置空、再赋值」的中间态；
 * - 只有终止（completed / failed）才把它写成「没有节点」。
 */
export async function commitRunTransition(
  run: StoredRun,
  transition: RunTransition,
): Promise<void> {
  const { state } = run;
  state.status = transition.status;
  if (transition.currentNodeId === undefined) {
    delete state.current_node_id;
  } else {
    state.current_node_id = transition.currentNodeId;
  }
  if (transition.bumpRevision) state.revision += 1;
  await writeRun(run);
}

/** 只落盘节点级修改（例如节点完成、但下一个节点尚未交接）。 */
export async function commitNodeChanges(run: StoredRun): Promise<void> {
  await writeRun(run);
}

// ─── 节点级 ─────────────────────────────────────────────────────────────────

/** 开始（或重新开始）一次执行：attempt +1，记录开始时间。 */
export function markNodeRunning(
  state: RunState,
  nodeId: string,
  options: { keepOutputs: boolean },
): void {
  const previous = nodeState(state, nodeId);
  state.nodes[nodeId] = {
    status: NodeStatus.RUNNING,
    attempt: previous.attempt + 1,
    started_at: now(),
    outputs: options.keepOutputs ? previous.outputs : {},
  };
}

/** 节点暂停等待用户回答；保留已经产出的部分产物。 */
export function markNodeWaiting(
  state: RunState,
  nodeId: string,
  question: string,
  outputs: ArtifactOutputs,
): void {
  state.nodes[nodeId] = { ...sameAttempt(state, nodeId), status: NodeStatus.WAITING, outputs, question };
}

/** 节点失败；保留已经产出的部分产物供排查。 */
export function markNodeFailed(
  state: RunState,
  nodeId: string,
  error: string,
  outputs: ArtifactOutputs,
): void {
  state.nodes[nodeId] = {
    ...sameAttempt(state, nodeId),
    status: NodeStatus.FAILED,
    finished_at: now(),
    outputs,
    error,
  };
}

/** 节点完成；分支节点同时记录选中的分支键。 */
export function markNodeCompleted(
  state: RunState,
  nodeId: string,
  outputs: ArtifactOutputs,
  branch: string | undefined,
): void {
  state.nodes[nodeId] = {
    ...sameAttempt(state, nodeId),
    status: NodeStatus.COMPLETED,
    finished_at: now(),
    outputs,
    ...(branch ? { branch } : {}),
  };
}

/** 节点位于未选中的分支上，不会执行。 */
export function markNodeSkipped(state: RunState, nodeId: string): void {
  state.nodes[nodeId] = { status: NodeStatus.SKIPPED, attempt: nodeState(state, nodeId).attempt, outputs: {} };
}

/** 重试时把节点恢复为未执行；attempt 作为累计执行次数保留。 */
export function resetNode(state: RunState, nodeId: string): void {
  state.nodes[nodeId] = { status: NodeStatus.PENDING, attempt: nodeState(state, nodeId).attempt, outputs: {} };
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
