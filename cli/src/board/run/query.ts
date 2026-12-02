import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { BoardError, messageOf } from "../errors.js";
import type {
  NodeState,
  RunDetail,
  RunStatus,
  RunSummary,
  Step,
  WorkflowDefinition,
} from "../types.js";
import { parseWorkflow } from "../workflow/parse.js";
import { isRunId } from "./id.js";
import { readState, type RunState } from "./state.js";

/**
 * run 的读取与状态派生。与 engine 是两份实现，派生规则对应 engine/src/run/query.ts：
 * - 有效时间线 = 去掉带 superseded_by 的 step；head = 有效时间线最后一个 step；
 * - run 状态由 head 决定，节点状态由该节点在有效时间线上最近一次 step 决定。
 */
export async function listRuns(dataDir: string, workflowId?: string): Promise<RunSummary[]> {
  const runsDir = path.join(dataDir, "runs");
  if (!existsSync(runsDir)) return [];

  const summaries: RunSummary[] = [];
  for (const entry of await readdir(runsDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !isRunId(entry.name)) continue;
    try {
      const state = await readState(path.join(runsDir, entry.name, "run.json"));
      if (workflowId === undefined || state.workflow_id === workflowId) {
        summaries.push(summarize(state));
      }
    } catch {
      // 无法读取或版本不兼容的 run 跳过
    }
  }
  return summaries.sort(
    (a, b) =>
      Date.parse(b.created_at) - Date.parse(a.created_at) || b.run_id.localeCompare(a.run_id),
  );
}

/** 读取一个 run：run.json + 工作流快照，并派生各节点状态。 */
export async function readRun(dataDir: string, runId: string): Promise<RunDetail> {
  if (!isRunId(runId)) throw new BoardError("invalid_input", `Invalid run id: ${runId}`);
  const runDir = path.join(dataDir, "runs", runId);
  const stateFile = path.join(runDir, "run.json");
  if (!existsSync(stateFile)) throw new BoardError("not_found", `Run "${runId}" not found`);

  const state = await readState(stateFile);
  const workflowFile = path.join(runDir, "workflow.json");
  let workflow: WorkflowDefinition;
  try {
    workflow = parseWorkflow(JSON.parse(await readFile(workflowFile, "utf8")), workflowFile);
  } catch (error) {
    throw new BoardError("run_invalid", `Workflow snapshot is unusable: ${messageOf(error)}`);
  }

  return {
    ...summarize(state),
    workspace_root: state.workspace_root,
    params: state.params,
    workflow,
    steps: state.steps,
    nodes: deriveNodes(workflow, state.steps),
  };
}

/** 每个节点的状态；不在时间线上的节点为 idle。 */
export function deriveNodes(
  workflow: WorkflowDefinition,
  steps: readonly Step[],
): Record<string, NodeState> {
  const active = activeSteps(steps);
  const nodes: Record<string, NodeState> = {};
  for (const node of workflow.nodes) {
    const own = active.filter((step) => step.node === node.id);
    const latest = own.at(-1);
    const completed = own.filter((step) => step.status === "completed").at(-1);
    const state: NodeState = {
      status: latest?.status ?? "idle",
      visits: own.length,
      outputs: completed?.outputs ?? {},
    };
    if (latest?.status === "waiting") state.question = latest.interactions.at(-1)?.question ?? "";
    if (latest?.status === "failed" && latest.error !== undefined) state.error = latest.error;
    if (latest?.status === "completed" && latest.branch !== undefined) state.branch = latest.branch;
    nodes[node.id] = state;
  }
  return nodes;
}

export function runStatusOf(head: Step): RunStatus {
  switch (head.status) {
    case "running":
    case "waiting":
      return "active";
    case "completed":
      return "succeeded";
    case "failed":
      return "failed";
  }
}

function activeSteps(steps: readonly Step[]): Step[] {
  return steps.filter((step) => step.superseded_by === undefined);
}

function summarize(state: RunState): RunSummary {
  const head = activeSteps(state.steps).at(-1);
  if (!head) throw new BoardError("run_invalid", `Run "${state.run_id}" has no active steps`);
  return {
    run_id: state.run_id,
    workflow_id: state.workflow_id,
    status: runStatusOf(head),
    current_node: head.node,
    created_at: state.created_at,
  };
}
