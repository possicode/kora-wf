import path from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { BoardError, isRecord } from "./errors.js";
import type { RunEvents } from "./events.js";
import { listRuns, readRun } from "./runs.js";
import type { ApiError, ApiErrorCode, WorkflowSummary, WorkspaceInfo } from "./types.js";
import { listWorkflows, loadWorkflow, messageOf } from "./workflows.js";
import { resolveWorkflowDir, type Workspace } from "./workspace.js";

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

/** 同 engine 的 run id 规则。 */
const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9-]*$/;

/** 所有接口只读磁盘、不写任何文件；`/api/notify` 只做广播。 */
export function createBoardApp({ workspace, events, staticRoot }: BoardAppOptions): Hono {
  const app = new Hono();

  const workflowDir = (): string => {
    const dir = resolveWorkflowDir(workspace);
    if (!dir) {
      throw new BoardError(
        "not_found",
        "kora-wf skill is not installed in this workspace or the user home; run `kora-wf install` first",
      );
    }
    return dir;
  };

  app.get("/api/workspace", (c) =>
    c.json<WorkspaceInfo>({ root: workspace.root, workflow_dir: resolveWorkflowDir(workspace) }),
  );

  app.get("/api/workflows", async (c) => {
    const dir = resolveWorkflowDir(workspace);
    if (!dir) return c.json<WorkflowSummary[]>([]);
    const [workflows, runs] = await Promise.all([listWorkflows(dir), listRuns(workspace.dataDir)]);
    return c.json<WorkflowSummary[]>(
      workflows.map((workflow) => ({
        ...workflow,
        latest_run: runs.find((run) => run.workflow_id === workflow.id) ?? null,
      })),
    );
  });

  app.get("/api/workflows/:id", async (c) =>
    c.json(await loadWorkflow(workflowDir(), c.req.param("id"))),
  );

  app.get("/api/runs", async (c) =>
    c.json(await listRuns(workspace.dataDir, c.req.query("workflow") || undefined)),
  );

  app.get("/api/runs/:id", async (c) => c.json(await readRun(workspace.dataDir, c.req.param("id"))));

  app.get("/api/events", (c) => events.stream(c));

  app.post("/api/notify", async (c) => {
    const body: unknown = await c.req.json().catch(() => undefined);
    if (
      !isRecord(body) ||
      typeof body.run_id !== "string" ||
      !RUN_ID.test(body.run_id) ||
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

  app.all("/api/*", () => {
    throw new BoardError("not_found", "Unknown API");
  });

  if (staticRoot) app.use("*", serveStatic({ root: staticRoot }));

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
