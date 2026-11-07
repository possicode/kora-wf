import { appendFile, mkdir, rename, writeFile } from "node:fs/promises";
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

export async function appendAnswer(
  runDir: string,
  nodeId: string,
  reply: string,
): Promise<void> {
  await mkdir(runDir, { recursive: true });
  await appendFile(
    path.join(runDir, "answers.jsonl"),
    `${JSON.stringify({
      node_id: nodeId,
      reply,
      created_at: new Date().toISOString(),
    })}\n`,
    "utf8",
  );
}

export async function appendRunEvent(
  runDir: string,
  event: Record<string, unknown>,
): Promise<void> {
  await mkdir(runDir, { recursive: true });
  await appendFile(
    path.join(runDir, "events.jsonl"),
    `${JSON.stringify({ ...event, created_at: new Date().toISOString() })}\n`,
    "utf8",
  );
}

export function runDirectory(projectRoot: string, runId: string): string {
  return path.join(projectRoot, ".workflow", "runs", runId);
}
