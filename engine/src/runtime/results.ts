import path from "node:path";
import { nodeState } from "../state.js";
import {
  type ArtifactState,
  type EngineResult,
  type RunState,
  type Workflow,
  type WorkflowNode,
} from "../types.js";

/** 构造等待输入的返回结果，带上问题、revision 和节点上下文路径，供 agent 追问用户。 */
export function waitingResult(
  state: RunState,
  node: WorkflowNode,
  runDir: string,
): EngineResult {
  const nodeDir = path.join(runDir, "nodes", node.id);
  return {
    action: "request_input",
    run_id: state.run_id,
    node_id: node.id,
    skill: node.skill,
    question: nodeState(state, node.id).question ?? "",
    revision: state.revision,
    context_path: path.join(nodeDir, "context.yaml"),
    output_directory: path.join(nodeDir, "output"),
  };
}

/** 重放等待中的节点：不改变任何状态，只把同一 revision 的问题再返回一次。 */
export function replayWaiting(
  workflow: Workflow,
  state: RunState,
  runDir: string,
): EngineResult {
  const nodeId = state.current_node_id;
  const node = workflow.nodes.find((candidate) => candidate.id === nodeId);
  if (!node) throw new Error(`Run state has no node: ${nodeId}`);

  return waitingResult(state, node, runDir);
}

/** 构造节点失败的返回结果，带上出错节点、错误信息和已有产物。 */
export function failureResult(
  state: RunState,
  node: WorkflowNode,
  error: string,
): EngineResult {
  return {
    action: "report_failure",
    run_id: state.run_id,
    node_id: node.id,
    error,
    outputs: aggregateOutputs(state),
  };
}

/** 把 run 的最终状态转成对外结果：失败时带上出错节点和错误信息，成功时汇总全部产物。 */
export function finalResult(state: RunState): EngineResult {
  if (state.status === "failed") {
    const failed = Object.entries(state.nodes).find(([, value]) => value.status === "failed");
    return {
      action: "report_failure",
      run_id: state.run_id,
      ...(failed ? { node_id: failed[0] } : {}),
      error: failed?.[1].error ?? "Workflow failed",
      outputs: aggregateOutputs(state),
    };
  }

  return {
    action: "report_success",
    run_id: state.run_id,
    outputs: aggregateOutputs(state),
  };
}

/** 汇总所有节点产物，键名为 "<节点id>.<产物名>"，值包含绝对路径。 */
export function aggregateOutputs(state: RunState): Record<string, ArtifactState> {
  return Object.fromEntries(
    Object.entries(state.nodes).flatMap(([nodeId, node]) =>
      Object.entries(node.outputs).map(([name, artifact]) => [
        `${nodeId}.${name}`,
        artifact,
      ]),
    ),
  );
}
