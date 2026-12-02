import type { Hono } from "hono";
import { requiredString } from "../json.js";
import { listRuns } from "../run/query.js";
import type { WorkflowSummary } from "../types.js";
import { listWorkflows, loadWorkflow } from "../workflow/read.js";
import { resolveWorkflowDir } from "../workspace.js";
import { invalidInput, readJsonBody } from "./body.js";
import type { RouteContext } from "./context.js";

export function registerWorkflowRoutes(app: Hono, context: RouteContext): void {
  const { workspace, requireWorkflowDir } = context;

  app.post("/api/workflows", async (c) => {
    const dir = resolveWorkflowDir(workspace);
    if (!dir) return c.json<WorkflowSummary[]>([]);
    const [workflows, runs] = await Promise.all([
      listWorkflows(dir),
      listRuns(workspace.dataDir),
    ]);
    return c.json<WorkflowSummary[]>(
      workflows.map((workflow) => ({
        ...workflow,
        latest_run: runs.find((run) => run.workflow_id === workflow.id) ?? null,
      })),
    );
  });

  app.post("/api/workflow", async (c) => {
    const body = await readJsonBody(c);
    const id = requiredString(body, "id", invalidInput);
    return c.json(await loadWorkflow(requireWorkflowDir(), id));
  });
}
