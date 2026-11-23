import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import {
  type NodeRunState,
  type RunState,
  type Workflow,
  runStateSchema,
} from "./types.js";

export function newRunId(workflowId: string): string {
  const timestamp = new Date()
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z")
    .replace("T", "-");
  return `${timestamp}-${workflowId}-${randomBytes(3).toString("hex")}`;
}

export function createRunState(
  workflow: Workflow,
  workflowDigest: string,
  params: Record<string, unknown>,
): RunState {
  return {
    run_id: newRunId(workflow.id),
    workflow_id: workflow.id,
    workflow_version: workflowDigest,
    params,
    status: "running",
    revision: 0,
    nodes: Object.fromEntries(
      workflow.nodes.map((node) => [
        node.id,
        {
          status: "pending" as const,
          attempt: 0,
          outputs: {},
        },
      ]),
    ),
  };
}

export async function saveRunState(runDir: string, state: RunState): Promise<void> {
  await mkdir(runDir, { recursive: true });
  const runFile = path.join(runDir, "run.json");
  const temporary = `${runFile}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, "utf8");
  await rename(temporary, runFile);
}

export async function loadRunState(runDir: string): Promise<RunState> {
  return runStateSchema.parse(
    JSON.parse(await readFile(path.join(runDir, "run.json"), "utf8")),
  );
}

export function nodeState(state: RunState, nodeId: string): NodeRunState {
  const value = state.nodes[nodeId];
  if (!value) throw new Error(`Run state has no node: ${nodeId}`);
  return value;
}

const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9-]*$/;

/**
 * 所有 run 的状态与产物统一存放在用户目录下的 `~/.kora-wf/workflow`，
 * 与具体工作区解耦。可用环境变量 `KORA_WF_DATA_DIR` 覆盖（主要供测试隔离使用）。
 */
export function runsDataDirectory(): string {
  const override = process.env.KORA_WF_DATA_DIR;
  if (override && override.length > 0) return override;
  return path.join(os.homedir(), ".kora-wf", "workflow");
}

export function runDirectory(runId: string): string {
  if (!RUN_ID.test(runId)) {
    throw new Error(`Invalid run id: ${runId}`);
  }
  return path.join(runsDataDirectory(), "runs", runId);
}
