import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { BOARD_API_PREFIX } from "@possicode/kora-wf-board-contract";
import type { Workspace } from "../workspace.ts";
import { createApi } from "./routes.ts";
import type { EventBus } from "../events/event-bus.ts";
import { ApiResult } from "./response.ts";

export interface BoardAppOptions {
  workspace: Workspace;
  bus: EventBus;
  /** 前端静态资源根目录；不传则只提供接口（测试用）。 */
  staticRoot?: string;
}

/** 组装 board：`/api/*` 接口 + 前端静态资源 + 统一错误响应。 */
export function createBoardApp({ workspace, bus, staticRoot }: BoardAppOptions): Hono {
  const app = new Hono();
  app.route(BOARD_API_PREFIX, createApi(workspace, bus));
  if (staticRoot) serveFrontend(app, staticRoot);
  app.onError(ApiResult.failure);
  return app;
}

/**
 * 托管前端构建产物。前端用 BrowserRouter：仅导航请求（Accept 含 text/html）回退到 index.html，
 * 静态资源缺失时仍是 404，不会被 HTML 掩盖。
 *
 * 缓存策略：`/static/*` 文件名带内容哈希，可长期强缓存；入口 index.html 每次回源验证，
 * 否则浏览器会按启发式缓存旧入口，发布后首次打开仍是旧版本。
 */
function serveFrontend(app: Hono, root: string): void {
  const staticFiles = serveStatic({ root });
  const indexFallback = serveStatic({ root, path: "index.html" });
  app.use("/static/*", async (context, next) => {
    const response = await staticFiles(context, next);
    if (response instanceof Response) {
      response.headers.set("Cache-Control", "public, max-age=31536000, immutable");
      return response;
    }
  });
  app.use("*", async (context, next) => {
    const response = await staticFiles(context, next);
    if (!(response instanceof Response)) return;
    // `/` 由目录索引直接返回 index.html，同样属于入口，不能长缓存
    if (response.headers.get("Content-Type")?.startsWith("text/html")) {
      response.headers.set("Cache-Control", "no-cache");
    }
    return response;
  });
  app.get("*", (context, next) => {
    const acceptsHtml = (context.req.header("Accept") ?? "").includes("text/html");
    if (!acceptsHtml) return next();
    context.header("Cache-Control", "no-cache");
    return indexFallback(context, next);
  });
}
