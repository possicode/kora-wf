import { once } from "node:events";
import { serve } from "@hono/node-server";
import { createBoardApp } from "./app.js";

export interface BoardServerOptions {
  /** 前端静态资源根目录（绝对路径），需包含 index.html */
  staticRoot: string;
  host: string;
  /** 监听端口（1-65535） */
  port: number;
}

export interface BoardServer {
  url: string;
  port: number;
  close: () => Promise<void>;
}

export async function startBoardServer(
  options: BoardServerOptions,
): Promise<BoardServer> {
  const app = createBoardApp({ staticRoot: options.staticRoot });

  const server = serve(
    { fetch: app.fetch, hostname: options.host, port: options.port },
  );

  await once(server, "listening");

  return {
    url: `http://${options.host}:${options.port}`,
    port: options.port,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}
