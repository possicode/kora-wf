import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";
import type { RunState, Workflow } from "./types.js";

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
  const now = new Date().toISOString();
  return {
    schema_version: 1,
    run_id: newRunId(workflow.id),
    workflow_id: workflow.id,
    workflow_version: workflowDigest,
    params,
    status: "running",
    nodes: Object.fromEntries(
      workflow.nodes.map((node) => [
        node.id,
        {
          status: "pending" as const,
          attempt: 0,
          rounds: [],
          questions: [],
          outputs: {},
        },
      ]),
    ),
    created_at: now,
    updated_at: now,
  };
}

export async function saveRunState(runDir: string, state: RunState): Promise<void> {
  await mkdir(runDir, { recursive: true });
  state.updated_at = new Date().toISOString();
  const target = path.join(runDir, "run.json");
  const temporary = `${target}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, "utf8");
  await rename(temporary, target);
}

const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9-]*$/;

export function runDirectory(workspaceRoot: string, runId: string): string {
  if (!RUN_ID.test(runId)) {
    throw new Error(`Invalid run id: ${runId}`);
  }
  return path.join(workspaceRoot, ".workflow", "runs", runId);
}
