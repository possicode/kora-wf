import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createBoardApp } from "../src/api/app.ts";
import type {
  ApiResponse,
  BoardOverview,
  RunChangedEvent,
  RunDetail,
  WorkflowDetail,
} from "@possicode/kora-wf-board-contract";
import { EventBus } from "../src/events/event-bus.ts";
import {
  BOARD_EVENT,
  GENERAL_RES_CODE,
  RUN_RES_CODE,
  WORKFLOW_RES_CODE,
} from "@possicode/kora-wf-board-contract";

const RUN_CODE = RUN_RES_CODE.FIND_RUN_DETAIL;
const WORKFLOW_CODE = WORKFLOW_RES_CODE.FIND_WORKFLOW_DETAIL;
import { createWorkspace, resolveWorkflowDir } from "../src/workspace.ts";

const temporaryRoots: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryRoots.splice(0).map((root) => rm(root, { recursive: true })),
  );
});

const LOOP_YAML = `
id: loop
description: 构建与验收循环
params:
  project_dir:
    default: ./app
    description: 项目目录
nodes:
  - id: build
    name: 构建
    skill: build-skill
    next: verify
    max_visits: 3
    outputs:
      report:
        path: report.md
  - id: verify
    skill: verify-skill
    branch:
      passed: $end
      rework: build
    outputs:
      verdict:
        path: verdict
        type: directory
        required: false
`;

/** 与 engine start 时写入的快照一致：默认值已展开。 */
const LOOP_SNAPSHOT = {
  id: "loop",
  description: "构建与验收循环",
  params: { project_dir: { default: "./app", description: "项目目录" } },
  nodes: [
    {
      id: "build",
      name: "构建",
      skill: "build-skill",
      next: "verify",
      max_visits: 3,
      inputs: {},
      outputs: { report: { path: "report.md", type: "file", required: true } },
    },
    {
      id: "verify",
      skill: "verify-skill",
      branch: { passed: "$end", rework: "build" },
      inputs: {},
      outputs: {
        verdict: { path: "verdict", type: "directory", required: false },
      },
    },
  ],
};

interface Fixture {
  root: string;
  home: string;
  request: (url: string, init?: RequestInit) => Promise<Response>;
  /** 除 SSE 外的接口统一 POST，参数走请求体。 */
  post: (path: string, body?: Record<string, unknown>) => Promise<Response>;
  events: EventBus;
}

async function createFixture({
  install = "project",
}: { install?: "project" | "user" | "none" } = {}): Promise<Fixture> {
  const base = await mkdtemp(path.join(os.tmpdir(), "workflow-board-"));
  temporaryRoots.push(base);
  const root = path.join(base, "workspace");
  const home = path.join(base, "home");
  await mkdir(root, { recursive: true });
  await mkdir(home, { recursive: true });

  if (install !== "none") {
    const skillDir = path.join(
      install === "project" ? root : home,
      ".agents",
      "skills",
      "kora-wf",
    );
    await mkdir(path.join(skillDir, "assets", "workflows"), { recursive: true });
    await writeFile(path.join(skillDir, "SKILL.md"), "# kora-wf\n", "utf8");
    await writeFile(path.join(skillDir, "assets", "workflows", "loop.yaml"), LOOP_YAML, "utf8");
    await writeFile(
      path.join(skillDir, "assets", "workflows", "broken.yaml"),
      "id: broken\nnodes: []\n",
      "utf8",
    );
    await writeFile(
      path.join(skillDir, "assets", "workflows", "mismatch.yaml"),
      "id: other\nnodes: []\n",
      "utf8",
    );
  }

  const events = new EventBus();
  const app = createBoardApp({ workspace: createWorkspace(root, home), bus: events });
  return {
    root,
    home,
    events,
    request: (url: string, init?: RequestInit) => Promise.resolve(app.request(url, init)),
    /** 除 SSE 外的接口统一 POST，参数走请求体。 */
    post: (path: string, body: Record<string, unknown> = {}) =>
      Promise.resolve(
        app.request(path, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      ),
  };
}

interface StepInput {
  seq: number;
  node: string;
  status: string;
  [key: string]: unknown;
}

async function writeRun(
  root: string,
  runId: string,
  {
    createdAt,
    steps,
    title = "测试运行",
    schema = 4,
    workflowId = "loop",
  }: { createdAt: string; steps: StepInput[]; title?: string; schema?: number; workflowId?: string },
): Promise<void> {
  const dir = path.join(root, ".workflow", "runs", runId);
  await mkdir(dir, { recursive: true });
  const state = {
    schema,
    run_id: runId,
    title,
    workflow_id: workflowId,
    workspace_root: root,
    params: { project_dir: "./app" },
    created_at: createdAt,
    steps: steps.map((step) => ({
      started_at: createdAt,
      interactions: [],
      ...step,
    })),
  };
  await writeFile(path.join(dir, "run.json"), JSON.stringify(state), "utf8");
  await writeFile(path.join(dir, "workflow.json"), JSON.stringify(LOOP_SNAPSHOT), "utf8");
}

/** 读取响应体；接口的 HTTP 状态恒为 200，结果只看 code。 */
async function body<T>(response: Response | Promise<Response>): Promise<ApiResponse<T>> {
  const resolved = await response;
  expect(resolved.status).toBe(200);
  return (await resolved.json()) as ApiResponse<T>;
}

/** 成功响应：断言 code 为 0 并取出 data。 */
async function data<T>(response: Response | Promise<Response>): Promise<T> {
  const result = await body<T>(response);
  expect([result.code, result.msg]).toEqual([0, "success"]);
  return result.data;
}

/** 失败响应：断言 data 为 null、msg 非空，返回失败码。 */
async function errorCode(response: Response | Promise<Response>): Promise<number> {
  const result = await body<unknown>(response);
  expect(result.code).not.toBe(0);
  expect(result.data).toBeNull();
  expect(result.msg).toBeTruthy();
  return result.code;
}

describe("board workspace", () => {
  it("优先项目级 kora-wf，其次用户级，都没有时为 null", async () => {
    const project = await createFixture({ install: "project" });
    expect(
      resolveWorkflowDir(createWorkspace(project.root, project.home)),
    ).toBe(path.join(project.root, ".agents", "skills", "kora-wf", "assets", "workflows"));

    const user = await createFixture({ install: "user" });
    expect(
      resolveWorkflowDir(createWorkspace(user.root, user.home)),
    ).toBe(path.join(user.home, ".agents", "skills", "kora-wf", "assets", "workflows"));

    const none = await createFixture({ install: "none" });
    expect(resolveWorkflowDir(createWorkspace(none.root, none.home))).toBeNull();
    expect(await data<BoardOverview>(none.post("/api/overview"))).toEqual({
      workspace: { root: none.root, workflow_dir: null },
      workflows: [],
      runs: [],
      total: 0,
      page: 1,
      page_size: 8,
      total_pages: 1,
      workflow_last_run_at: {},
    });
  });
});

describe("board overview api", () => {
  it("一次返回工作区、工作流与 run 记录，跳过 id 与文件名不一致的文件", async () => {
    const { root, post } = await createFixture();
    await writeRun(root, "run-old", {
      createdAt: "2026-12-01T09:00:00.000+08:00",
      title: "首次运行",
      steps: [{ seq: 1, node: "build", status: "running" }],
    });
    await writeRun(root, "run-new", {
      createdAt: "2026-12-02T09:00:00.000+08:00",
      title: "构建验收",
      steps: [{ seq: 1, node: "build", status: "failed", error: "boom" }],
    });

    const overview = await data<BoardOverview>(post("/api/overview"));
    expect(overview.workspace.workflow_dir).toBe(
      path.join(root, ".agents", "skills", "kora-wf", "assets", "workflows"),
    );
    expect(overview.workflows.map((workflow) => workflow.id)).toEqual([
      "broken",
      "loop",
    ]);
    const loop = overview.workflows.find((workflow) => workflow.id === "loop");
    expect(loop?.description).toBe("构建与验收循环");
    expect(loop?.params).toEqual({
      project_dir: { default: "./app", description: "项目目录" },
    });
    expect(
      overview.runs.map((run) => [run.run_id, run.title, run.workflow_id, run.status]),
    ).toEqual([
      ["run-new", "构建验收", "loop", "failed"],
      ["run-old", "首次运行", "loop", "active"],
    ]);
  });

  it("run 列表分页：每页 8 条、按创建时间倒序，超出末页返回空列表", async () => {
    const { root, post } = await createFixture();
    for (let day = 1; day <= 12; day += 1) {
      const label = String(day).padStart(2, "0");
      await writeRun(root, `run-${label}`, {
        createdAt: `2026-12-${label}T09:00:00.000+08:00`,
        workflowId: day === 1 ? "other" : "loop",
        steps: [{ seq: 1, node: "build", status: "running" }],
      });
    }

    const first = await data<BoardOverview>(post("/api/overview"));
    expect(first).toMatchObject({ total: 12, page: 1, page_size: 8, total_pages: 2 });
    expect(first.runs.map((run) => run.run_id)).toEqual([
      "run-12",
      "run-11",
      "run-10",
      "run-09",
      "run-08",
      "run-07",
      "run-06",
      "run-05",
    ]);
    // 工作流最近一次 run 不受分页影响：other 只有最旧的 run-01
    expect(first.workflow_last_run_at).toEqual({
      loop: "2026-12-12T09:00:00.000+08:00",
      other: "2026-12-01T09:00:00.000+08:00",
    });

    const second = await data<BoardOverview>(post("/api/overview", { page: 2 }));
    expect(second).toMatchObject({ total: 12, page: 2, page_size: 8, total_pages: 2 });
    expect(second.runs.map((run) => run.run_id)).toEqual([
      "run-04",
      "run-03",
      "run-02",
      "run-01",
    ]);

    const beyond = await data<BoardOverview>(post("/api/overview", { page: 99 }));
    expect(beyond).toMatchObject({ total: 12, page: 99, total_pages: 2 });
    expect(beyond.runs).toEqual([]);

    expect(await errorCode(post("/api/overview", { page: 0 }))).toBe(GENERAL_RES_CODE.PARAM_ERROR.code);
    expect(await errorCode(post("/api/overview", { page: 1.5 }))).toBe(
      GENERAL_RES_CODE.PARAM_ERROR.code,
    );
    expect(await errorCode(post("/api/overview", { page: "1" }))).toBe(
      GENERAL_RES_CODE.PARAM_ERROR.code,
    );
  });
});

describe("board runs api", () => {
  it("列表按创建时间倒序，跳过版本不兼容的 run", async () => {
    const { root, post } = await createFixture();
    await writeRun(root, "a", {
      createdAt: "2026-12-01T09:00:00.000+08:00",
      steps: [{ seq: 1, node: "build", status: "running" }],
    });
    await writeRun(root, "b", {
      createdAt: "2026-12-02T09:00:00.000+08:00",
      steps: [{ seq: 1, node: "build", status: "waiting" }],
    });
    await writeRun(root, "c", {
      createdAt: "2026-12-03T09:00:00.000+08:00",
      steps: [{ seq: 1, node: "build", status: "running" }],
      workflowId: "other",
    });
    await writeRun(root, "d", {
      createdAt: "2026-12-04T09:00:00.000+08:00",
      steps: [{ seq: 1, node: "build", status: "running" }],
      schema: 3,
    });

    const overview = await data<BoardOverview>(post("/api/overview"));
    expect(
      overview.runs.map((run) => [run.run_id, run.status, run.current_node]),
    ).toEqual([
      ["c", "active", "build"],
      ["b", "active", "build"],
      ["a", "active", "build"],
    ]);

    expect(await errorCode(post("/api/run", { run_id: "d" }))).toBe(RUN_CODE.SCHEMA_UNSUPPORTED.code);
    expect(await errorCode(post("/api/run", { run_id: "missing" }))).toBe(RUN_CODE.RUN_NOT_FOUND.code);
    expect(await errorCode(post("/api/run", { run_id: "../x" }))).toBe(GENERAL_RES_CODE.PARAM_ERROR.code);
  });

  it("工作流快照读不出来或不是一个快照时返回 SNAPSHOT_INVALID", async () => {
    const { root, post } = await createFixture();
    await writeRun(root, "bad-snapshot", {
      createdAt: "2026-12-02T09:00:00.000+08:00",
      steps: [{ seq: 1, node: "build", status: "running" }],
    });
    await writeFile(
      path.join(root, ".workflow", "runs", "bad-snapshot", "workflow.json"),
      JSON.stringify({ id: "loop" }),
      "utf8",
    );

    expect(
      await errorCode(post("/api/run", { run_id: "bad-snapshot" })),
    ).toBe(RUN_CODE.SNAPSHOT_INVALID.code);
  });

  it("快照字段结构不再由 board 校验，原样交给前端画图", async () => {
    // 快照由 engine 校验后写入，board 无条件信任：只挡「不是一个快照」，字段级结构不再重复校验
    const { root, post } = await createFixture();
    await writeRun(root, "sparse-snapshot", {
      createdAt: "2026-12-02T09:00:00.000+08:00",
      steps: [{ seq: 1, node: "build", status: "running" }],
    });
    await writeFile(
      path.join(root, ".workflow", "runs", "sparse-snapshot", "workflow.json"),
      JSON.stringify({ id: "loop", params: {}, nodes: [] }),
      "utf8",
    );

    const run = await data<RunDetail>(post("/api/run", { run_id: "sparse-snapshot" }));
    expect(run.workflow.nodes).toEqual([]);
    expect(run.nodes).toEqual({});
  });

  it("按有效时间线派生节点状态：作废 step 不计入，产物取最近一次完成", async () => {
    const { root, post } = await createFixture();
    const report = (seq: number) => ({
      report: { path: `/abs/${seq}/report.md`, type: "file" },
    });
    // build → verify(rework) → build → verify(failed) → 从 build 重跑：3、4 作废，5 为新的 build
    await writeRun(root, "loop-run", {
      createdAt: "2026-12-02T09:00:00.000+08:00",
      steps: [
        { seq: 1, node: "build", status: "completed", outputs: report(1) },
        { seq: 2, node: "verify", status: "completed", branch: "rework", outputs: {} },
        { seq: 3, node: "build", status: "completed", outputs: report(3), superseded_by: 5 },
        { seq: 4, node: "verify", status: "failed", error: "boom", superseded_by: 5 },
        {
          seq: 5,
          node: "build",
          status: "waiting",
          interactions: [{ question: "用哪个框架？" }],
        },
      ],
    });

    const run = await data<RunDetail>(post("/api/run", { run_id: "loop-run" }));
    expect(run.status).toBe("active");
    expect(run.current_node).toBe("build");
    expect(run.steps).toHaveLength(5);
    expect(run.workflow.nodes).toHaveLength(2);
    expect(run.nodes.build).toEqual({
      status: "waiting",
      visits: 2,
      question: "用哪个框架？",
      outputs: report(1),
    });
    expect(run.nodes.verify).toEqual({
      status: "completed",
      visits: 1,
      branch: "rework",
      outputs: {},
    });
  });

  it("run 状态由 head 决定，未执行节点为 idle", async () => {
    const { root, post } = await createFixture();
    await writeRun(root, "done", {
      createdAt: "2026-12-02T09:00:00.000+08:00",
      steps: [
        { seq: 1, node: "build", status: "completed", outputs: {} },
        { seq: 2, node: "verify", status: "completed", branch: "passed", outputs: {} },
      ],
    });
    await writeRun(root, "fresh", {
      createdAt: "2026-12-02T09:00:00.000+08:00",
      steps: [{ seq: 1, node: "build", status: "running" }],
    });

    expect((await data<RunDetail>(post("/api/run", { run_id: "done" }))).status).toBe("succeeded");
    const fresh = await data<RunDetail>(post("/api/run", { run_id: "fresh" }));
    expect(fresh.nodes.verify).toEqual({ status: "idle", visits: 0, outputs: {} });
  });
});

describe("board workflow api", () => {
  it("按 id 返回工作流目录中的定义与源文件，默认值已展开", async () => {
    const { root, post } = await createFixture();
    const detail = await data<WorkflowDetail>(post("/api/workflow", { workflow_id: "loop" }));
    expect(detail.source).toBe(
      path.join(root, ".agents", "skills", "kora-wf", "assets", "workflows", "loop.yaml"),
    );
    expect(detail.workflow).toEqual(LOOP_SNAPSHOT);
  });

  it("不存在、id 与文件名不一致、结构无法解析、未安装与非法 id 分别返回对应错误码", async () => {
    const { root, post } = await createFixture();
    await writeFile(
      path.join(root, ".agents", "skills", "kora-wf", "assets", "workflows", "renamed.yaml"),
      LOOP_YAML,
      "utf8",
    );
    expect(await errorCode(post("/api/workflow", { workflow_id: "missing" }))).toBe(
      WORKFLOW_CODE.WORKFLOW_NOT_FOUND.code,
    );
    expect(await errorCode(post("/api/workflow", { workflow_id: "renamed" }))).toBe(
      WORKFLOW_CODE.WORKFLOW_NOT_FOUND.code,
    );
    expect(await errorCode(post("/api/workflow", { workflow_id: "broken" }))).toBe(
      WORKFLOW_CODE.WORKFLOW_INVALID.code,
    );
    expect(await errorCode(post("/api/workflow", { workflow_id: "../loop" }))).toBe(
      GENERAL_RES_CODE.PARAM_ERROR.code,
    );
    expect(await errorCode(post("/api/workflow"))).toBe(GENERAL_RES_CODE.PARAM_ERROR.code);

    const none = await createFixture({ install: "none" });
    expect(await errorCode(none.post("/api/workflow", { workflow_id: "loop" }))).toBe(
      WORKFLOW_CODE.WORKFLOW_DIR_MISSING.code,
    );
  });
});

describe("board notify", () => {
  it("只广播本工作区的通知，非法请求返回 PARAM_ERROR", async () => {
    const { root, request, events } = await createFixture();
    const received: RunChangedEvent[] = [];
    events.subscribe(BOARD_EVENT.RUN_CHANGED, (event) => received.push(event));

    const post = (body: unknown) =>
      request("/api/notify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });

    expect(await data<null>(post({ workspace_root: root, run_id: "r-1" }))).toBeNull();
    expect(
      await data<null>(post({ workspace_root: path.join(root, "elsewhere"), run_id: "r-2" })),
    ).toBeNull();
    expect(await errorCode(post({ workspace_root: root, run_id: "../x" }))).toBe(GENERAL_RES_CODE.PARAM_ERROR.code);
    expect(await errorCode(post({ run_id: "r-3" }))).toBe(GENERAL_RES_CODE.PARAM_ERROR.code);

    expect(received).toEqual([{ run_id: "r-1" }]);
  });

  it("未知接口与旧 GET 形式都返回 NOT_FOUND", async () => {
    const { request, post } = await createFixture();
    expect(await errorCode(request("/api/unknown"))).toBe(GENERAL_RES_CODE.NOT_FOUND.code);
    expect(await errorCode(post("/api/unknown"))).toBe(GENERAL_RES_CODE.NOT_FOUND.code);
    // 接口改为 POST 后，GET 不再命中
    expect(await errorCode(request("/api/overview"))).toBe(GENERAL_RES_CODE.NOT_FOUND.code);
    // 已合并进 /api/overview 的旧接口不再存在
    expect(await errorCode(post("/api/workflows"))).toBe(GENERAL_RES_CODE.NOT_FOUND.code);
    expect(await errorCode(post("/api/runs"))).toBe(GENERAL_RES_CODE.NOT_FOUND.code);
  });

  it("未预期异常返回 SERVER_ERROR，HTTP 仍为 200", async () => {
    const { root, post } = await createFixture();
    // runs 目录被同名文件占用，readdir 抛 ENOTDIR
    await mkdir(path.join(root, ".workflow"), { recursive: true });
    await writeFile(path.join(root, ".workflow", "runs"), "", "utf8");
    expect(await errorCode(post("/api/overview"))).toBe(GENERAL_RES_CODE.SERVER_ERROR.code);
  });
});

describe("board static", () => {
  it("前端路由回退到 index.html，静态资源缺失 404，未知接口仍是 NOT_FOUND", async () => {
    const { root, home } = await createFixture();
    const web = path.join(root, "web");
    await mkdir(path.join(web, "static"), { recursive: true });
    await writeFile(path.join(web, "index.html"), "<!doctype html><title>board</title>", "utf8");
    await writeFile(path.join(web, "static", "index.abc123.js"), "console.log(1)", "utf8");
    const app = createBoardApp({
      workspace: createWorkspace(root, home),
      bus: new EventBus(),
      staticRoot: web,
    });

    const page = await app.request("/runs/weekly-report-1", {
      headers: { accept: "text/html,application/xhtml+xml" },
    });
    expect(page.status).toBe(200);
    expect(await page.text()).toMatch(/<title>board<\/title>/);
    // 入口不能长缓存，否则发布后浏览器仍命中旧 index.html
    expect(page.headers.get("cache-control")).toBe("no-cache");
    const rootPage = await app.request("/", { headers: { accept: "text/html" } });
    expect(rootPage.headers.get("cache-control")).toBe("no-cache");

    // 带内容哈希的产物长期强缓存
    const asset = await app.request("/static/index.abc123.js", { headers: { accept: "*/*" } });
    expect(asset.status).toBe(200);
    expect(asset.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");

    // 静态资源缺失不回退，避免把 404 掩盖成 HTML（这是文件服务，不走接口包装）
    expect((await app.request("/missing.js", { headers: { accept: "*/*" } })).status).toBe(404);
    expect(await errorCode(app.request("/api/unknown"))).toBe(GENERAL_RES_CODE.NOT_FOUND.code);
  });
});
