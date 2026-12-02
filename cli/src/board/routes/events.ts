import path from "node:path";
import type { Hono } from "hono";
import { BoardError } from "../errors.js";
import { isRecord } from "../json.js";
import { isRunId } from "../run/id.js";
import type { RouteContext } from "./context.js";

export function registerEventRoutes(app: Hono, { workspace, events }: RouteContext): void {
  app.get("/api/events", (c) => events.stream(c));

  app.post("/api/notify", async (c) => {
    const body: unknown = await c.req.json().catch(() => undefined);
    if (
      !isRecord(body) ||
      !isRunId(body.run_id) ||
      typeof body.workspace_root !== "string"
    ) {
      throw new BoardError("invalid_input", "Expected { workspace_root, run_id }");
    }
    // 固定端口下其他工作区的 engine 也会通知到这里，只处理本工作区的
    if (path.resolve(body.workspace_root) === workspace.root) {
      events.publish({ run_id: body.run_id });
    }
    return c.body(null, 204);
  });
}
