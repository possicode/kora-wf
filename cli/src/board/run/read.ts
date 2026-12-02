import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { z } from "zod";
import type { RunDetail, RunSummary, WorkflowDefinition } from "../contract.js";
import { BoardError, errorMessage } from "../errors.js";
import { runFiles, type Workspace } from "../workspace.js";
import { parseSnapshot } from "../workflow/read.js";
import { nodeStates, summarize } from "./query.js";
import { isRunId, RUN_SCHEMA_VERSION, runStateSchema, type RunState } from "./schema.js";

/** 唯一读 `.workflow/runs/` 的地方。 */

/** 列出本工作区的全部 run；按创建时间倒序，不可读或不兼容的 run 跳过。 */
export async function listRunSummaries(workspace: Workspace): Promise<RunSummary[]> {
  if (!existsSync(workspace.runsDir)) return [];

  const summaries: RunSummary[] = [];
  for (const entry of await readdir(workspace.runsDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !isRunId(entry.name)) continue;
    try {
      summaries.push(summarize(await readState(runFiles(workspace, entry.name).state)));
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
export async function loadRun(workspace: Workspace, runId: string): Promise<RunDetail> {
  if (!isRunId(runId)) throw new BoardError("invalid_input", `Invalid run id: ${runId}`);
  const files = runFiles(workspace, runId);
  if (!existsSync(files.state)) throw new BoardError("not_found", `Run "${runId}" not found`);

  const state = await readState(files.state);
  let workflow: WorkflowDefinition;
  try {
    workflow = parseSnapshot(JSON.parse(await readFile(files.snapshot, "utf8")), files.snapshot);
  } catch (error) {
    throw new BoardError("run_invalid", `Workflow snapshot is unusable: ${errorMessage(error)}`);
  }

  return {
    ...summarize(state),
    workspace_root: state.workspace_root,
    params: state.params,
    workflow,
    steps: state.steps,
    nodes: nodeStates(workflow, state.steps),
  };
}

/**
 * 错误语义：版本不符 → run_unsupported（提示升级 kora-wf）；其余解析失败 → run_invalid。
 * 版本号先单独判断，避免被 zod 的字段错误掩盖。
 */
async function readState(file: string): Promise<RunState> {
  let document: unknown;
  try {
    document = JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    throw new BoardError("run_invalid", `${file}: ${errorMessage(error)}`);
  }
  if (!isRecord(document)) {
    throw new BoardError("run_invalid", `${file}: run state must be an object`);
  }
  if (document.schema !== RUN_SCHEMA_VERSION) {
    throw new BoardError(
      "run_unsupported",
      `${file}: run schema ${String(document.schema)} is not supported by this board (expects ${RUN_SCHEMA_VERSION}); upgrade kora-wf`,
    );
  }
  const parsed = runStateSchema.safeParse(document);
  if (!parsed.success) {
    throw new BoardError("run_invalid", `${file}: ${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
