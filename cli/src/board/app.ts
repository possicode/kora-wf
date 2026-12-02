import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { BoardError, messageOf } from "./errors.js";
import type { RunEvents } from "./events.js";
import { registerRoutes } from "./routes/index.js";
import type { ApiError, ApiErrorCode } from "./types.js";
import type { Workspace } from "./workspace.js";

export interface BoardAppOptions {
  workspace: Workspace;
  events: RunEvents;
  /** 前端静态资源根目录；不传则只提供接口（测试用）。 */
  staticRoot?: string;
}

const STATUS: Record<ApiErrorCode, ContentfulStatusCode> = {
  not_found: 404,
  invalid_input: 400,
  workflow_invalid: 422,
  run_unsupported: 422,
  run_invalid: 422,
};

/** 所有接口只读磁盘、不写任何文件；`/api/notify` 只做广播。 */
export function createBoardApp({ workspace, events, staticRoot }: BoardAppOptions): Hono {
  const app = new Hono();

  registerRoutes(app, { workspace, events });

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
        STATUS[error.code],
      );
    }
    return c.json({ error: { code: "internal", message: messageOf(error) } }, 500);
  });

  return app;
}
