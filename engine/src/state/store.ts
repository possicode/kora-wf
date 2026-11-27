import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { NodeStatus } from "../protocol.js";
import {
  loadWorkflow,
  WORKFLOW_DIRECTORY_LABEL,
} from "../workflow/definition.js";
import type { Workflow } from "../workflow/schema.js";
import type { JsonObject } from "../workflow/values.js";
import { runDirectory, runFilePath } from "./layout.js";
import { type RunState, RunStatus, runStateSchema } from "./schema.js";

/** 一次 run 的完整上下文：工作流定义 + 持久化状态 + 所在目录。引擎内部统一传它。 */
export interface Run {
  workflow: Workflow;
  state: RunState;
  dir: string;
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
  await saveRun(run);
  return run;
}

/** 读取 run 状态并重新加载对应工作流；工作流内容哈希变了就报错，避免用新定义跑旧的 run。 */
export async function loadRun(skillRoot: string, runId: string): Promise<Run> {
  const dir = runDirectory(runId);
  if (!existsSync(runFilePath(dir))) {
    throw new Error(`Run not found: ${runId}`);
  }
  const state = runStateSchema.parse(
    JSON.parse(await readFile(runFilePath(dir), "utf8")),
  );
  const { workflow, digest } = await loadWorkflow(skillRoot, state.workflow_id);
  if (state.workflow_version !== digest) {
    throw new Error(
      `Workflow "${WORKFLOW_DIRECTORY_LABEL}/${state.workflow_id}.yaml" has changed since run ${state.run_id} started; start a new run`,
    );
  }
  return { workflow, state, dir };
}

/** 原子写入 run.json（先写临时文件再 rename）。 */
export async function saveRun(run: Run): Promise<void> {
  await mkdir(run.dir, { recursive: true });
  const runFile = runFilePath(run.dir);
  const temporary = `${runFile}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(run.state, null, 2)}\n`, "utf8");
  await rename(temporary, runFile);
}

function newRunId(workflowId: string): string {
  const timestamp = new Date()
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z")
    .replace("T", "-");
  return `${timestamp}-${workflowId}-${randomBytes(3).toString("hex")}`;
}
