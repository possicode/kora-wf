import type { Hono } from "hono";
import type { RouteContext } from "./context.js";
import { registerEventRoutes } from "./events.js";
import { registerOverviewRoutes } from "./overview.js";
import { registerRunRoutes } from "./run.js";

/** 按资源分组挂载接口。 */
export function registerRoutes(app: Hono, context: RouteContext): void {
  registerOverviewRoutes(app, context);
  registerRunRoutes(app, context);
  registerEventRoutes(app, context);
}
