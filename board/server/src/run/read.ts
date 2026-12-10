import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import {
  headStep,
  isRunId,
  runPaths,
  runsDir,
  RUN_SCHEMA_VERSION,
  stepPaths,
  type RunPaths,
  type RunState,
  type Workflow,
} from "@possicode/kora-wf-engine";
import type { NodeState, RunDetail, RunSummary } from "@possicode/kora-wf-board-contract";
import { BoardError, errorMessage } from "../errors.ts";
import { GENERAL_RES_CODE, RUN_RES_CODE } from "@possicode/kora-wf-board-contract";
import type { Workspace } from "../workspace.ts";
import { nodeStates, summarize } from "./query.ts";

/**
 * 唯一读 `.workflow/runs/` 的地方。路径、结构与派生规则都来自 engine（engine/src/index.ts），
 * 这里只负责把文件读出来并按页面需要的形状组装。
 */

const CODE = RUN_RES_CODE.FIND_RUN_DETAIL;

/** 列出本工作区的全部 run；按创建时间倒序，不可读或不兼容的 run 跳过。 */
export async function listRunSummaries(workspace: Workspace): Promise<RunSummary[]> {
  const dir = runsDir(workspace.dataDir);
  if (!existsSync(dir)) return [];

  const summaries: RunSummary[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !isRunId(entry.name)) continue;
    try {
      summaries.push(summarize(await readState(runPaths(workspace.dataDir, entry.name))));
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
  const paths = runPaths(workspace.dataDir, runId);
  if (!existsSync(paths.stateFile)) throw new BoardError(CODE.RUN_NOT_FOUND, runId);

  const state = await readState(paths);
  const workflow = await readSnapshot(paths.workflowFile);
  try {
    const nodes = nodeStates(workflow, state);
    fillCurrentOutputs(paths.dir, workflow, state, nodes);
    return {
      ...summarize(state),
      workspace_root: state.workspace_root,
      params: state.params,
      workflow,
      steps: state.steps,
      nodes,
    };
  } catch (error) {
    // 有效时间线为空：engine 不会写出这种文件，只可能是被外部改坏
    throw new BoardError(CODE.STATE_INVALID, `${paths.stateFile}: ${errorMessage(error)}`);
  }
}

/**
 * head 尚未完成时，节点可能已经把产物写进 step 输出目录，但 run.json 只在 completed 时记录
 * outputs。这里按磁盘现状补齐当前执行的产物，避免节点等待回答时面板仍显示「未产出」。
 */
function fillCurrentOutputs(
  runDir: string,
  workflow: Workflow,
  state: RunState,
  nodes: Record<string, NodeState>,
): void {
  const head = headStep(state);
  if (head.status === "completed") return;
  const node = workflow.nodes.find((item) => item.id === head.node);
  const visited = nodes[head.node];
  if (!node || !visited) return;

  const { outputDir } = stepPaths(runDir, head);
  for (const [name, spec] of Object.entries(node.outputs)) {
    const artifact = path.resolve(outputDir, spec.path);
    if (existsSync(artifact)) visited.outputs[name] = { path: artifact, type: spec.type };
  }
}

/**
 * 读取 run.json。结构由 engine 写入并保证，这里只挡两件事：
 * 文件读不出来 / 不是对象，以及 schema 版本不是 board 支持的（提示升级 kora-wf）。
 * 版本号先单独判断，避免与文件损坏混为一谈。
 */
async function readState(paths: RunPaths): Promise<RunState> {
  let document: unknown;
  try {
    document = JSON.parse(await readFile(paths.stateFile, "utf8"));
  } catch (error) {
    throw new BoardError(CODE.STATE_INVALID, `${paths.stateFile}: ${errorMessage(error)}`);
  }
  if (!isRecord(document)) {
    throw new BoardError(CODE.STATE_INVALID, `${paths.stateFile}: run state must be an object`);
  }
  if (document.schema !== RUN_SCHEMA_VERSION) {
    throw new BoardError(
      CODE.SCHEMA_UNSUPPORTED,
      `${paths.stateFile}: schema ${String(document.schema)}, board expects ${RUN_SCHEMA_VERSION}`,
    );
  }
  // 字段结构由 engine 保证，不再重复校验
  return document as unknown as RunState;
}

/**
 * 读取 workflow.json 快照。快照是 engine 校验后写入的，这里只挡「不是一个快照」：
 * 读不出来、不是对象、没有 nodes 数组。字段级结构不再重复校验。
 */
async function readSnapshot(file: string): Promise<Workflow> {
  let document: unknown;
  try {
    document = JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    throw new BoardError(CODE.SNAPSHOT_INVALID, `${file}: ${errorMessage(error)}`);
  }
  if (!isRecord(document) || !Array.isArray(document.nodes)) {
    throw new BoardError(CODE.SNAPSHOT_INVALID, `${file}: not a workflow snapshot`);
  }
  return document as unknown as Workflow;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
