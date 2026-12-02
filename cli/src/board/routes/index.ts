import type { Hono } from "hono";
import type { RouteContext } from "./context.js";
import { registerEventRoutes } from "./events.js";
import { registerRunRoutes } from "./runs.js";
import { registerWorkflowRoutes } from "./workflows.js";
import { registerWorkspaceRoutes } from "./workspace.js";

/** 按资源分组挂载接口。 */
export function registerRoutes(app: Hono, context: RouteContext): void {
  registerWorkspaceRoutes(app, context);
  registerWorkflowRoutes(app, context);
  registerRunRoutes(app, context);
  registerEventRoutes(app, context);
}
