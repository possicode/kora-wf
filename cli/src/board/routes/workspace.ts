import type { Hono } from "hono";
import type { WorkspaceInfo } from "../types.js";
import { resolveWorkflowDir } from "../workspace.js";
import type { RouteContext } from "./context.js";

export function registerWorkspaceRoutes(app: Hono, { workspace }: RouteContext): void {
  app.post("/api/workspace", (c) =>
    c.json<WorkspaceInfo>({
      root: workspace.root,
      workflow_dir: resolveWorkflowDir(workspace),
    }),
  );
}
