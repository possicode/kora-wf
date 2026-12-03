import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { z } from "zod";
import type { RunDetail, RunSummary, WorkflowDefinition } from "../contract.ts";
import { BoardError, errorMessage } from "../errors.ts";
import { GENERAL_RES_CODE, RUN_RES_CODE } from "../response-codes.ts";
import { runFiles, type Workspace } from "../workspace.ts";
import { parseSnapshot } from "../workflow/read.ts";
import { nodeStates, summarize } from "./query.ts";
import { isRunId, RUN_SCHEMA_VERSION, runStateSchema, type RunState } from "./schema.ts";

/** 唯一读 `.workflow/runs/` 的地方。 */

const CODE = RUN_RES_CODE.FIND_RUN_DETAIL;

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
    (left, right) =>
      Date.parse(right.created_at) - Date.parse(left.created_at) ||
      right.run_id.localeCompare(left.run_id),
  );
}

/** 读取一个 run：run.json + 工作流快照，并派生各节点状态。 */
export async function loadRun(workspace: Workspace, runId: string): Promise<RunDetail> {
  // runId 会拼进路径，这里不依赖调用方的校验
  if (!isRunId(runId)) throw new BoardError(GENERAL_RES_CODE.PARAM_ERROR, `invalid run id ${runId}`);
  const files = runFiles(workspace, runId);
  if (!existsSync(files.state)) throw new BoardError(CODE.RUN_NOT_FOUND, runId);

  const state = await readState(files.state);
  const workflow = await readSnapshot(files.snapshot);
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
 * 读取 run.json。版本不符 → SCHEMA_UNSUPPORTED（提示升级 kora-wf）；其余失败 → STATE_INVALID。
 * 版本号先单独判断，避免被 zod 的字段错误掩盖。
 */
async function readState(file: string): Promise<RunState> {
  const document = await readJson(file).catch((error: unknown) => {
    throw new BoardError(CODE.STATE_INVALID, `${file}: ${errorMessage(error)}`);
  });
  if (!isRecord(document)) {
    throw new BoardError(CODE.STATE_INVALID, `${file}: run state must be an object`);
  }
  if (document.schema !== RUN_SCHEMA_VERSION) {
    throw new BoardError(
      CODE.SCHEMA_UNSUPPORTED,
      `${file}: schema ${String(document.schema)}, board expects ${RUN_SCHEMA_VERSION}`,
    );
  }
  const parsed = runStateSchema.safeParse(document);
  if (!parsed.success) {
    throw new BoardError(CODE.STATE_INVALID, `${file}: ${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}

/** 读取 workflow.json 快照；读取、JSON 解析、结构校验任一失败都是 SNAPSHOT_INVALID。 */
async function readSnapshot(file: string): Promise<WorkflowDefinition> {
  try {
    return parseSnapshot(await readJson(file));
  } catch (error) {
    throw new BoardError(CODE.SNAPSHOT_INVALID, `${file}: ${errorMessage(error)}`);
  }
}

async function readJson(file: string): Promise<unknown> {
  return JSON.parse(await readFile(file, "utf8"));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
