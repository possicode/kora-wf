import {
  listWorkflows,
  type WorkflowSummary as EngineWorkflowSummary,
} from "@possicode/kora-wf-engine";
import type { BoardOverview, WorkflowSummary } from "@possicode/kora-wf-board-contract";
import { listRunSummaries } from "./run/read.ts";
import { resolveWorkflowDir, type Workspace } from "./workspace.ts";

/** 列表页的全部数据：工作区、可选工作流、run 记录一次读出，避免多次请求间状态不一致。 */
export async function readOverview(workspace: Workspace): Promise<BoardOverview> {
  const workflowDir = resolveWorkflowDir(workspace);
  const [workflows, runs] = await Promise.all([
    workflowDir === null ? [] : listWorkflows(workflowDir).then(toSummaries),
    listRunSummaries(workspace),
  ]);
  return {
    workspace: { root: workspace.root, workflow_dir: workflowDir },
    workflows,
    runs,
  };
}

/** 清单直接来自 engine（解析失败的跳过、id 与文件名不一致的跳过），这里只去掉文件路径。 */
function toSummaries(list: readonly EngineWorkflowSummary[]): WorkflowSummary[] {
  return list.map(({ id, description, params }) => ({
    id,
    ...(description ? { description } : {}),
    params,
  }));
}
