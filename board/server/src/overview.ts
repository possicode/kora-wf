import {
  listWorkflows,
  type WorkflowSummary as EngineWorkflowSummary,
} from "@possicode/kora-wf-engine";
import {
  BOARD_RUN_PAGE_SIZE,
  type BoardOverview,
  type RunSummary,
  type WorkflowSummary,
} from "@possicode/kora-wf-board-contract";
import { listRunSummaries } from "./run/read.ts";
import { resolveWorkflowDir, type Workspace } from "./workspace.ts";

/** 列表页的数据：工作区、可选工作流与当前页 run 一次读出，避免多次请求间状态不一致。 */
export async function readOverview(
  workspace: Workspace,
  requestedPage = 1,
): Promise<BoardOverview> {
  const workflowDir = resolveWorkflowDir(workspace);
  const [workflows, allRuns] = await Promise.all([
    workflowDir === null ? [] : listWorkflows(workflowDir).then(toSummaries),
    listRunSummaries(workspace),
  ]);
  const total = allRuns.length;
  const totalPages = Math.max(1, Math.ceil(total / BOARD_RUN_PAGE_SIZE));
  const page = Math.max(1, requestedPage);
  const offset = (page - 1) * BOARD_RUN_PAGE_SIZE;
  return {
    workspace: { root: workspace.root, workflow_dir: workflowDir },
    workflows,
    runs: allRuns.slice(offset, offset + BOARD_RUN_PAGE_SIZE),
    total,
    page,
    page_size: BOARD_RUN_PAGE_SIZE,
    total_pages: totalPages,
    workflow_last_run_at: lastRunAtByWorkflow(allRuns),
  };
}

/** runs 已按创建时间倒序，每个工作流取第一条即最近一次。 */
function lastRunAtByWorkflow(runs: readonly RunSummary[]): Record<string, string> {
  const latest: Record<string, string> = {};
  for (const run of runs) {
    latest[run.workflow_id] ??= run.created_at;
  }
  return latest;
}

/** 清单直接来自 engine（解析失败的跳过、id 与文件名不一致的跳过），这里只去掉文件路径。 */
function toSummaries(list: readonly EngineWorkflowSummary[]): WorkflowSummary[] {
  return list.map(({ id, description, params }) => ({
    id,
    ...(description ? { description } : {}),
    params,
  }));
}
