import { NodeStatus, RunStatus } from "../domain.js";
import {
  EngineAction,
  type ExecuteNode,
  type NodeHandoff,
  type ReportFailure,
  type RequestInput,
  type RunFinished,
  type RunOutputs,
} from "../protocol.js";
import { nodePaths } from "../state/layout.js";
import { type RunState, nodeState } from "../state/schema.js";
import type { WorkflowNode } from "../workflow/schema.js";
import type { Run } from "./run.js";

/**
 * 把 run 状态翻译成对外返回值。这里只读状态，不做任何迁移。
 */

/** 请 agent 执行节点；revision 取自刚刚完成的交接。 */
export function executeResult(run: Run, node: WorkflowNode): ExecuteNode {
  return { action: EngineAction.EXECUTE_NODE, ...handoff(run, node) };
}

/** 请 agent 追问用户；同一 revision 可以被 continue 重放任意次。 */
export function waitingResult(run: Run, node: WorkflowNode): RequestInput {
  const question = nodeState(run.state, node.id).question ?? "";
  return { action: EngineAction.REQUEST_INPUT, ...handoff(run, node), question };
}

/** 节点刚刚失败：带上出错节点、错误信息和已有产物。 */
export function failureResult(run: Run, node: WorkflowNode, error: string): ReportFailure {
  return {
    action: EngineAction.REPORT_FAILURE,
    run_id: run.state.run_id,
    node_id: node.id,
    error,
    outputs: aggregateOutputs(run.state),
  };
}

/** 已到终态的 run：失败时找出出错节点，成功时汇总全部产物。 */
export function finalResult(state: RunState): RunFinished {
  switch (state.status) {
    case RunStatus.FAILED: {
      const failed = Object.entries(state.nodes).find(
        ([, value]) => value.status === NodeStatus.FAILED,
      );
      return {
        action: EngineAction.REPORT_FAILURE,
        run_id: state.run_id,
        ...(failed ? { node_id: failed[0] } : {}),
        error: failed?.[1].error ?? "Workflow failed",
        outputs: aggregateOutputs(state),
      };
    }

    case RunStatus.COMPLETED:
      return {
        action: EngineAction.REPORT_SUCCESS,
        run_id: state.run_id,
        outputs: aggregateOutputs(state),
      };

    case RunStatus.RUNNING:
    case RunStatus.WAITING:
      throw new Error(`Run "${state.run_id}" is not finished: ${state.status}`);
  }
}

function handoff(run: Run, node: WorkflowNode): NodeHandoff {
  const paths = nodePaths(run.dir, node.id);
  return {
    run_id: run.state.run_id,
    node_id: node.id,
    skill: node.skill,
    revision: run.state.revision,
    context_path: paths.contextPath,
    output_directory: paths.outputDir,
  };
}

/** 汇总所有节点产物，键名为 "<节点id>.<产物名>"，值包含绝对路径。 */
function aggregateOutputs(state: RunState): RunOutputs {
  return Object.fromEntries(
    Object.entries(state.nodes).flatMap(([nodeId, node]) =>
      Object.entries(node.outputs).map(([name, artifact]) => [
        `${nodeId}.${name}`,
        artifact,
      ]),
    ),
  );
}
