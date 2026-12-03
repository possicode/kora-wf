import { Hono } from "hono";
import path from "node:path";
import { z } from "zod";
import { isRunId } from "../../../../engine/src/index.ts";
import { BoardError } from "../errors.ts";
import { GENERAL_RES_CODE } from "../response-codes.ts";
import { readOverview } from "../overview.ts";
import { loadRun } from "../run/read.ts";
import type { Workspace } from "../workspace.ts";
import type { EventBus } from "./event-bus.ts";
import { ApiResult, readBody } from "./http.ts";
import { streamRunEvents } from "./sse.ts";

/** 请求体里的 run_id；与 engine 的 run 目录规则同一处定义。 */
const runIdSchema = z.string().refine(isRunId, "invalid run_id");

const runRequestSchema = z.object({ run_id: runIdSchema });

const notifyRequestSchema = z.object({
  workspace_root: z.string(),
  run_id: runIdSchema,
});

/**
 * `/api/*` 路由表。全部只读磁盘、不写文件；除 SSE 外一律 POST + JSON 请求体，
 * 响应统一为 ApiResponse。
 */
export function createApi(workspace: Workspace, bus: EventBus): Hono {
  const api = new Hono();

  /** 列表页数据。 */
  api.post("/overview", async (context) =>
    ApiResult.success(context, await readOverview(workspace)),
  );

  /** 单个 run 详情。 */
  api.post("/run", async (context) => {
    const { run_id } = await readBody(context, runRequestSchema);
    return ApiResult.success(context, await loadRun(workspace, run_id));
  });

  /** engine 写命令成功后上报；固定端口下其他工作区也会打到这里，只广播本工作区的。 */
  api.post("/notify", async (context) => {
    const { workspace_root, run_id } = await readBody(context, notifyRequestSchema);
    if (path.resolve(workspace_root) === workspace.root) bus.publish("run-changed", { run_id });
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
