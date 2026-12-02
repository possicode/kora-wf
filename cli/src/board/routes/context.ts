import type { RunEvents } from "../events.js";
import type { Workspace } from "../workspace.js";

/** 路由处理器共享的依赖；由 app.ts 组装后传入。 */
export interface RouteContext {
  workspace: Workspace;
  events: RunEvents;
  /** 当前生效的工作流目录；未安装 kora-wf 技能时抛 not_found。 */
  requireWorkflowDir(): string;
}
