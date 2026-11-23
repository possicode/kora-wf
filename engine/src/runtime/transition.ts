import { saveRunState } from "../state.js";
import type { RunState } from "../types.js";

/**
 * run 级状态（`status` / `current_node_id` / `revision`）的唯一写入口。
 * 节点级字段（各节点的 status、outputs、branch、attempt 等）由调用方自行维护，
 * 它们只属于某一次节点执行，不参与跨节点的交接。
 */
export interface RunTransition {
  status: RunState["status"];
  /**
   * 交接目标：下一个节点，或仍在进行中的同一个节点。
   * 缺省表示没有节点在跑（终态、或在两个节点之间）。
   */
  currentNodeId?: string;
  /** 是否产生了对外的新动作（execute_node / request_input）；是则递增 revision。 */
  bumpRevision?: boolean;
}

/** 纯内存应用，不落盘，便于先算完再一次性写。 */
export function applyTransition(state: RunState, transition: RunTransition): void {
  state.status = transition.status;
  if (transition.currentNodeId === undefined) {
    delete state.current_node_id;
  } else {
    state.current_node_id = transition.currentNodeId;
  }
  if (transition.bumpRevision) state.revision += 1;
}

/**
 * 应用并落盘。凡是要改 run 级状态，都走这里：
 * - 节点之间交接时直接覆盖 `current_node_id`，不存在「先置空、再赋值」的中间态；
 * - 只有终止（completed / failed）才把它写成「没有节点」。
 */
export async function commitTransition(
  runDir: string,
  state: RunState,
  transition: RunTransition,
): Promise<void> {
  applyTransition(state, transition);
  await saveRunState(runDir, state);
}
