import type { BoardOverview } from "./contract.ts";
import { listRunSummaries } from "./run/read.ts";
import { listWorkflowSummaries } from "./workflow/read.ts";
import { resolveWorkflowDir, type Workspace } from "./workspace.ts";

/** 列表页的全部数据：工作区、可选工作流、run 记录一次读出，避免多次请求间状态不一致。 */
export async function readOverview(workspace: Workspace): Promise<BoardOverview> {
  const workflowDir = resolveWorkflowDir(workspace);
  const [workflows, runs] = await Promise.all([
    workflowDir === null ? [] : listWorkflowSummaries(workflowDir),
    listRunSummaries(workspace),
  ]);
  return {
    workspace: { root: workspace.root, workflow_dir: workflowDir },
    workflows,
    runs,
  };
}
