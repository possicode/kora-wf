import { Hono } from "hono";
import path from "node:path";
import { z } from "zod";
import {
  BOARD_EVENT,
  BOARD_NOTIFY_ROUTE,
  GENERAL_RES_CODE,
  type BoardNotifyRequest,
} from "@possicode/kora-wf-board-contract";
import { isRunId, WORKFLOW_NAME } from "@possicode/kora-wf-engine";
import { BoardError } from "../errors.ts";
import { readOverview } from "../overview.ts";
import { loadRun } from "../run/read.ts";
import { loadWorkflowDetail } from "../workflow/read.ts";
import type { Workspace } from "../workspace.ts";
import type { EventBus } from "../events/event-bus.ts";
import { readBody } from "./body.ts";
import { ApiResult } from "./response.ts";
import { streamRunEvents } from "./sse.ts";

/** 请求体里的 run_id；与 engine 的 run 目录规则同一处定义。 */
const runIdSchema = z.string().refine(isRunId, "invalid run_id");

const runRequestSchema = z.object({ run_id: runIdSchema });

/** 列表页分页参数；缺省第 1 页。 */
const overviewRequestSchema = z.object({
  page: z.number().int().min(1).default(1),
});

/** 工作流 id 即文件名，规则来自 engine。 */
const workflowRequestSchema = z.object({ workflow_id: z.string().regex(WORKFLOW_NAME) });

const notifyRequestSchema: z.ZodType<BoardNotifyRequest> = z.object({
  workspace_root: z.string(),
  run_id: runIdSchema,
});

/**
 * `/api/*` 路由表。全部只读磁盘、不写文件；除 SSE 外一律 POST + JSON 请求体，
 * 响应统一为 ApiResponse。
 */
export function createApi(workspace: Workspace, bus: EventBus): Hono {
  const api = new Hono();

  /** 列表页数据（含分页后的 run 列表）。 */
  api.post("/overview", async (context) => {
    const { page } = await readBody(context, overviewRequestSchema);
    return ApiResult.success(context, await readOverview(workspace, page));
  });

  /** 单个 run 详情。 */
  api.post("/run", async (context) => {
    const { run_id } = await readBody(context, runRequestSchema);
    return ApiResult.success(context, await loadRun(workspace, run_id));
  });

  /** 单个工作流定义（工作流目录中的当前版本，不是 run 快照）。 */
  api.post("/workflow", async (context) => {
    const { workflow_id } = await readBody(context, workflowRequestSchema);
    return ApiResult.success(context, await loadWorkflowDetail(workspace, workflow_id));
  });

  /** engine 写命令成功后上报；固定端口下其他工作区也会打到这里，只广播本工作区的。 */
  api.post(BOARD_NOTIFY_ROUTE, async (context) => {
    const { workspace_root, run_id } = await readBody(context, notifyRequestSchema);
    if (path.resolve(workspace_root) === workspace.root) {
      bus.publish(BOARD_EVENT.RUN_CHANGED, { run_id });
    }
    return ApiResult.success(context, null);
  });

  /** SSE：推送 run-changed，不套响应包装。 */
  api.get("/events", (context) => streamRunEvents(context, bus));

  /** 未知接口统一 404，避免落到静态资源中间件。 */
  api.all("*", () => {
    throw new BoardError(GENERAL_RES_CODE.NOT_FOUND);
  });

  return api;
}
