import { serveStatic } from "@hono/node-server/serve-static";
import { Hono, type Context } from "hono";
import path from "node:path";
import { z } from "zod";
import type { ApiError, BoardOverview, RunDetail } from "./contract.js";
import { BoardError, errorMessage, HTTP_STATUS } from "./errors.js";
import type { EventBus } from "./event-bus.js";
import { listRunSummaries, loadRun } from "./run/read.js";
import { isRunId } from "./run/schema.js";
import { streamRunEvents } from "./sse.js";
import { listWorkflowSummaries } from "./workflow/read.js";
import { resolveWorkflowDir, type Workspace } from "./workspace.js";

export interface BoardAppOptions {
  workspace: Workspace;
  bus: EventBus;
  /** 前端静态资源根目录；不传则只提供接口（测试用）。 */
  staticRoot?: string;
}

const runRequestSchema = z.object({
  run_id: z.string().min(1),
});

const notifySchema = z.object({
  workspace_root: z.string(),
  run_id: z.string().min(1).refine(isRunId, "run_id must match ^[A-Za-z0-9][A-Za-z0-9-]*$"),
});

/** 所有接口只读磁盘、不写任何文件；`/api/notify` 只做广播。 */
export function createBoardApp({ workspace, bus, staticRoot }: BoardAppOptions): Hono {
  const app = new Hono();

  app.post("/api/overview", async (c) => c.json<BoardOverview>(await readOverview(workspace)));

  app.post("/api/run", async (c) => {
    const { run_id } = await readBody(c, runRequestSchema);
    return c.json<RunDetail>(await loadRun(workspace, run_id));
  });

  app.post("/api/notify", async (c) => {
    const body = await readBody(c, notifySchema);
    // 固定端口下其他工作区的 engine 也会通知到这里，只处理本工作区的
    if (path.resolve(body.workspace_root) === workspace.root) bus.publish({ run_id: body.run_id });
    return c.body(null, 204);
  });

  app.get("/api/events", (c) => streamRunEvents(c, bus));

  // 未知接口统一 404 JSON，避免被静态资源中间件当成文件路径
  app.all("/api/*", () => {
    throw new BoardError("not_found", "Unknown API");
  });

  if (staticRoot) {
    app.use("*", serveStatic({ root: staticRoot }));
    // 前端用 BrowserRouter：仅导航请求（Accept 含 text/html）回退到 index.html，
    // 静态资源缺失时仍是 404，不会被 HTML 掩盖。
    const indexFallback = serveStatic({ root: staticRoot, path: "index.html" });
    app.get("*", (c, next) =>
      (c.req.header("Accept") ?? "").includes("text/html") ? indexFallback(c, next) : next(),
    );
  }

  app.onError((error, c) => {
    if (error instanceof BoardError) {
      return c.json<ApiError>(
        { error: { code: error.code, message: error.message } },
        HTTP_STATUS[error.code],
      );
    }
    return c.json({ error: { code: "internal", message: errorMessage(error) } }, 500);
  });

  return app;
}

/** 列表页的全部数据：工作区、可选工作流、run 记录一次返回。 */
async function readOverview(workspace: Workspace): Promise<BoardOverview> {
  const dir = resolveWorkflowDir(workspace);
  const [workflows, runs] = await Promise.all([
    dir === null ? [] : listWorkflowSummaries(dir),
    listRunSummaries(workspace),
  ]);
  return {
    workspace: { root: workspace.root, workflow_dir: dir },
    workflows,
    runs,
  };
}

/** 读取请求体并用 zod 校验；空体、非 JSON 或字段不合法一律 invalid_input。 */
async function readBody<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
  const body: unknown = await c.req.json().catch(() => undefined);
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new BoardError("invalid_input", z.prettifyError(parsed.error));
  return parsed.data;
}
