import type { RunEvents } from "../events.js";
import type { Workspace } from "../workspace.js";

/** 路由处理器共享的依赖；由 app.ts 组装后传入。 */
export interface RouteContext {
  workspace: Workspace;
  events: RunEvents;
}
