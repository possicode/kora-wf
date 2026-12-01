import { Hono } from "hono";
import { serveStatic } from "@hono/node-server/serve-static";

/** 只构造 Hono 应用，不监听端口；路由在此按模块追加，可用 app.request() 直接测试 */
export function createBoardApp({ staticRoot }: { staticRoot: string }): Hono {
  const app = new Hono();

  // 前端静态资源：目录回退到 index.html，未命中的路径交给 notFound
  app.use("*", serveStatic({ root: staticRoot }));
  app.notFound((c) => c.text("404 Not Found", 404));

  return app;
}
