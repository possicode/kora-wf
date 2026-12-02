import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { BoardError, isRecord, optionalString, requiredString } from "./errors.js";
import type {
  ArtifactRecord,
  Interaction,
  JsonValue,
  NodeState,
  RunDetail,
  RunStatus,
  RunSummary,
  Step,
  StepStatus,
  WorkflowDefinition,
} from "./types.js";
import { messageOf, parseWorkflow } from "./workflows.js";

/**
 * run 的读取与状态派生。与 engine 是两份实现，派生规则对应 engine/src/run/query.ts：
 * - 有效时间线 = 去掉带 superseded_by 的 step；head = 有效时间线最后一个 step；
 * - run 状态由 head 决定，节点状态由该节点在有效时间线上最近一次 step 决定。
 *
 * engine 修改 run.json 结构时会提升 schema 版本号，board 必须同步修改并更新 SUPPORTED_RUN_SCHEMA。
 */
export const SUPPORTED_RUN_SCHEMA = 3;

/** 同 engine/src/run/layout.ts，同时防止路径穿越。 */
const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9-]*$/;

const STEP_STATUSES: readonly StepStatus[] = ["running", "waiting", "completed", "failed"];

interface RunState {
  run_id: string;
  workflow_id: string;
  workspace_root: string;
  params: Record<string, JsonValue>;
  created_at: string;
  steps: Step[];
}

/** 列出 run，按创建时间倒序；无法读取或版本不兼容的 run 跳过。 */
export async function listRuns(dataDir: string, workflowId?: string): Promise<RunSummary[]> {
  const runsDir = path.join(dataDir, "runs");
  if (!existsSync(runsDir)) return [];

  const summaries: RunSummary[] = [];
  for (const entry of await readdir(runsDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !RUN_ID.test(entry.name)) continue;
    try {
      const state = await readState(path.join(runsDir, entry.name, "run.json"));
      if (workflowId === undefined || state.workflow_id === workflowId) {
        summaries.push(summarize(state));
      }
    } catch {
      // 跳过
    }
  }
  return summaries.sort(
    (a, b) =>
      Date.parse(b.created_at) - Date.parse(a.created_at) || b.run_id.localeCompare(a.run_id),
  );
}

/** 读取一个 run：run.json + 工作流快照，并派生各节点状态。 */
export async function readRun(dataDir: string, runId: string): Promise<RunDetail> {
  if (!RUN_ID.test(runId)) throw new BoardError("invalid_input", `Invalid run id: ${runId}`);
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

// ─── run.json 解析 ──────────────────────────────────────────────────────────

async function readState(file: string): Promise<RunState> {
  let document: unknown;
  try {
    document = JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    throw new BoardError("run_invalid", `${file}: ${messageOf(error)}`);
  }
  return parseState(document, file);
}

function parseState(document: unknown, origin: string): RunState {
  const fail = (message: string): never => {
    throw new BoardError("run_invalid", `${origin}: ${message}`);
  };
  if (!isRecord(document)) return fail("run state must be an object");
  if (document.schema !== SUPPORTED_RUN_SCHEMA) {
    throw new BoardError(
      "run_unsupported",
      `${origin}: run schema ${String(document.schema)} is not supported by this board (expects ${SUPPORTED_RUN_SCHEMA}); upgrade kora-wf`,
    );
  }
  if (!Array.isArray(document.steps)) return fail(`"steps" must be an array`);
  if (!isRecord(document.params)) return fail(`"params" must be an object`);
  return {
    run_id: requiredString(document, "run_id", fail),
    workflow_id: requiredString(document, "workflow_id", fail),
    workspace_root: requiredString(document, "workspace_root", fail),
    params: document.params as Record<string, JsonValue>,
    created_at: requiredString(document, "created_at", fail),
    steps: document.steps.map((step: unknown, index) =>
      parseStep(step, (message) => fail(`steps[${index}]: ${message}`)),
    ),
  };
}

function parseStep(value: unknown, fail: (message: string) => never): Step {
  if (!isRecord(value)) return fail("step must be an object");
  if (typeof value.seq !== "number") return fail(`"seq" must be a number`);
  const status = value.status;
  if (!STEP_STATUSES.includes(status as StepStatus)) return fail(`invalid status`);
  if (!Array.isArray(value.interactions)) return fail(`"interactions" must be an array`);

  const step: Step = {
    seq: value.seq,
    node: requiredString(value, "node", fail),
    status: status as StepStatus,
    started_at: requiredString(value, "started_at", fail),
    interactions: value.interactions.map((item: unknown) => parseInteraction(item, fail)),
  };
  const finishedAt = optionalString(value, "finished_at", fail);
  if (finishedAt !== undefined) step.finished_at = finishedAt;
  const branch = optionalString(value, "branch", fail);
  if (branch !== undefined) step.branch = branch;
  const error = optionalString(value, "error", fail);
  if (error !== undefined) step.error = error;
  if (typeof value.superseded_by === "number") step.superseded_by = value.superseded_by;
  if (value.outputs !== undefined) step.outputs = parseArtifacts(value.outputs, fail);
  return step;
}

function parseInteraction(value: unknown, fail: (message: string) => never): Interaction {
  if (!isRecord(value) || typeof value.question !== "string") {
    return fail("interaction must have a question");
  }
  const answer = optionalString(value, "answer", fail);
  return answer === undefined ? { question: value.question } : { question: value.question, answer };
}

function parseArtifacts(
  value: unknown,
  fail: (message: string) => never,
): Record<string, ArtifactRecord> {
  if (!isRecord(value)) return fail(`"outputs" must be an object`);
  const artifacts: Record<string, ArtifactRecord> = {};
  for (const [name, record] of Object.entries(value)) {
    if (!isRecord(record)) return fail(`output "${name}" must be an object`);
    artifacts[name] = {
      path: requiredString(record, "path", fail),
      type: record.type === "directory" ? "directory" : "file",
    };
  }
  return artifacts;
}
