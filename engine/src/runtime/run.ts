import { existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import {
  type RunState,
  type Workflow,
} from "../types.js";
import { loadRunState, runDirectory } from "../state.js";
import {
  loadWorkflow,
  WORKFLOW_DIRECTORY_LABEL,
} from "../workflow/definition.js";
import type { RunOptions } from "./contracts.js";

export interface LoadedRun {
  workflow: Workflow;
  state: RunState;
  runDir: string;
}

/** 读取 run 状态并重新加载对应工作流；工作流内容哈希变了就报错，避免用新定义跑旧的 run。 */
export async function loadRun(options: RunOptions): Promise<LoadedRun> {
  const runDir = runDirectory(options.workspaceRoot, options.runId);
  if (!existsSync(path.join(runDir, "run.json"))) {
    throw new Error(`Run not found: ${options.runId}`);
  }
  const state = await loadRunState(runDir);
  const { workflow, digest } = await loadWorkflow(
    options.skillRoot,
    state.workflow_id,
  );
  if (state.workflow_version !== digest) {
    throw new Error(
      `Workflow "${WORKFLOW_DIRECTORY_LABEL}/${state.workflow_id}.yaml" has changed since run ${state.run_id} started; start a new run`,
    );
  }
  return { workflow, state, runDir };
}

/**
 * 核对 run.json 中记录的所有产物是否仍然存在且类型未变。
 * 产物目录被手工删除或替换时直接报错，避免把失效路径继续交给 agent。
 */
export async function assertRecordedArtifacts(
  state: RunState,
  excludedNodeIds: ReadonlySet<string> = new Set(),
): Promise<void> {
  for (const [nodeId, node] of Object.entries(state.nodes)) {
    if (excludedNodeIds.has(nodeId)) continue;
    for (const [name, artifact] of Object.entries(node.outputs)) {
      const stats = await stat(artifact.path).catch(() => undefined);
      if (!stats) {
        throw new Error(
          `Recorded output "${nodeId}.${name}" is missing at ${artifact.path}; the run directory has been modified, start a new run`,
        );
      }
      if (artifact.type === "file" && !stats.isFile()) {
        throw new Error(
          `Recorded output "${nodeId}.${name}" is no longer a file: ${artifact.path}`,
        );
      }
      if (artifact.type === "directory" && !stats.isDirectory()) {
        throw new Error(
          `Recorded output "${nodeId}.${name}" is no longer a directory: ${artifact.path}`,
        );
      }
    }
  }
}
