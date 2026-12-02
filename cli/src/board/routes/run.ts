import type { Hono } from "hono";
import { requiredString } from "../json.js";
import { readRun } from "../run/query.js";
import { invalidInput, readJsonBody } from "./body.js";
import type { RouteContext } from "./context.js";

export function registerRunRoutes(app: Hono, { workspace }: RouteContext): void {
  app.post("/api/run", async (c) => {
    const body = await readJsonBody(c);
    const runId = requiredString(body, "run_id", invalidInput);
    return c.json(await readRun(workspace.dataDir, runId));
  });
}
