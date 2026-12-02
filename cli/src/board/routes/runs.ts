import type { Hono } from "hono";
import { optionalString, requiredString } from "../json.js";
import { listRuns, readRun } from "../run/query.js";
import { invalidInput, readJsonBody } from "./body.js";
import type { RouteContext } from "./context.js";

export function registerRunRoutes(app: Hono, { workspace }: RouteContext): void {
  app.post("/api/runs", async (c) => {
    const body = await readJsonBody(c);
    const workflowId = optionalString(body, "workflow_id", invalidInput);
    return c.json(await listRuns(workspace.dataDir, workflowId || undefined));
  });

  app.post("/api/run", async (c) => {
    const body = await readJsonBody(c);
    const runId = requiredString(body, "run_id", invalidInput);
    return c.json(await readRun(workspace.dataDir, runId));
  });
}
