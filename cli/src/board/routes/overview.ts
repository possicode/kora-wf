import type { Hono } from "hono";
import { listRuns } from "../run/query.js";
import type { BoardOverview } from "../types.js";
import { listWorkflows } from "../workflow/read.js";
import { resolveWorkflowDir } from "../workspace.js";
import type { RouteContext } from "./context.js";

/** 列表页的全部数据：工作区、可选工作流、run 记录一次返回。 */
export function registerOverviewRoutes(app: Hono, { workspace }: RouteContext): void {
  app.post("/api/overview", async (c) => {
    const dir = resolveWorkflowDir(workspace);
    const [workflows, runs] = await Promise.all([
      dir === null ? [] : listWorkflows(dir),
      listRuns(workspace.dataDir),
    ]);
    return c.json<BoardOverview>({
      workspace: { root: workspace.root, workflow_dir: dir },
      workflows,
      runs,
    });
  });
}
