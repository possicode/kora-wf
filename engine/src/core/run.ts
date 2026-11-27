import { randomBytes } from "node:crypto";
import { type JsonObject, NodeStatus, RunStatus } from "../domain.js";
import { runDirectory } from "../state/layout.js";
import type { RunState } from "../state/schema.js";
import { type StoredRun, readRun, writeRun } from "../state/store.js";
import { WORKFLOW_DIRECTORY_LABEL, loadWorkflow } from "../workflow/definition.js";
import type { Workflow } from "../workflow/schema.js";

/** 一次 run 的完整上下文：工作流定义 + 持久化状态 + 所在目录。引擎内部统一传它。 */
export interface Run extends StoredRun {
  workflow: Workflow;
}

/** 新建 run：生成 run id，所有节点置为 pending，立即落盘。 */
export async function createRun(
  workflow: Workflow,
  workflowDigest: string,
  params: JsonObject,
): Promise<Run> {
  const state: RunState = {
    run_id: newRunId(workflow.id),
    workflow_id: workflow.id,
    workflow_version: workflowDigest,
    params,
    status: RunStatus.RUNNING,
    revision: 0,
    nodes: Object.fromEntries(
      workflow.nodes.map((node) => [
        node.id,
        { status: NodeStatus.PENDING, attempt: 0, outputs: {} },
      ]),
    ),
  };
  const run: Run = { workflow, state, dir: runDirectory(state.run_id) };
  await writeRun(run);
  return run;
}

/** 读取 run 状态并重新加载对应工作流；工作流内容哈希变了就报错，避免用新定义跑旧的 run。 */
export async function loadRun(skillRoot: string, runId: string): Promise<Run> {
  const { state, dir } = await readRun(runId);
  const { workflow, digest } = await loadWorkflow(skillRoot, state.workflow_id);
  if (state.workflow_version !== digest) {
    throw new Error(
      `Workflow "${WORKFLOW_DIRECTORY_LABEL}/${state.workflow_id}.yaml" has changed since run ${state.run_id} started; start a new run`,
    );
  }
  return { workflow, state, dir };
}

function newRunId(workflowId: string): string {
  const timestamp = new Date()
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z")
    .replace("T", "-");
  return `${timestamp}-${workflowId}-${randomBytes(3).toString("hex")}`;
}
