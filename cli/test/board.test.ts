import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { RunEvents } from "../src/board/events.js";
import { createBoardApp } from "../src/board/app.js";
import type {
  ApiError,
  RunChangedEvent,
  RunDetail,
  RunSummary,
  WorkflowDefinition,
  WorkflowSummary,
  WorkspaceInfo,
} from "../src/board/types.js";
import { createWorkspace, resolveWorkflowDir } from "../src/board/workspace.js";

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
  events: RunEvents;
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
    await mkdir(path.join(skillDir, "workflows"), { recursive: true });
    await writeFile(path.join(skillDir, "SKILL.md"), "# kora-wf\n", "utf8");
    await writeFile(path.join(skillDir, "workflows", "loop.yaml"), LOOP_YAML, "utf8");
    await writeFile(
      path.join(skillDir, "workflows", "broken.yaml"),
      "id: broken\nnodes: []\n",
      "utf8",
    );
    await writeFile(
      path.join(skillDir, "workflows", "mismatch.yaml"),
      "id: other\nnodes: []\n",
      "utf8",
    );
  }

  const events = new RunEvents();
  const app = createBoardApp({ workspace: createWorkspace(root, home), events });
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
    schema = 3,
    workflowId = "loop",
  }: { createdAt: string; steps: StepInput[]; schema?: number; workflowId?: string },
): Promise<void> {
  const dir = path.join(root, ".workflow", "runs", runId);
  await mkdir(dir, { recursive: true });
  const state = {
    schema,
    run_id: runId,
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

async function json<T>(response: Response | Promise<Response>): Promise<T> {
  return (await (await response).json()) as T;
}

describe("board workspace", () => {
  it("优先项目级 kora-wf，其次用户级，都没有时为 null", async () => {
    const project = await createFixture({ install: "project" });
    assert.equal(
      resolveWorkflowDir(createWorkspace(project.root, project.home)),
      path.join(project.root, ".agents", "skills", "kora-wf", "workflows"),
    );

    const user = await createFixture({ install: "user" });
    assert.equal(
      resolveWorkflowDir(createWorkspace(user.root, user.home)),
      path.join(user.home, ".agents", "skills", "kora-wf", "workflows"),
    );

    const none = await createFixture({ install: "none" });
    assert.equal(resolveWorkflowDir(createWorkspace(none.root, none.home)), null);
    const info = await json<WorkspaceInfo>(none.post("/api/workspace"));
    assert.deepEqual(info, { root: none.root, workflow_dir: null });
    assert.deepEqual(await json(none.post("/api/workflows")), []);
  });
});

describe("board workflows api", () => {
  it("列出工作流并附带最近一次 run，跳过 id 与文件名不一致的文件", async () => {
    const { root, post } = await createFixture();
    await writeRun(root, "run-old", {
      createdAt: "2026-12-01T09:00:00.000+08:00",
      steps: [{ seq: 1, node: "build", status: "running" }],
    });
    await writeRun(root, "run-new", {
      createdAt: "2026-12-02T09:00:00.000+08:00",
      steps: [{ seq: 1, node: "build", status: "failed", error: "boom" }],
    });

    const workflows = await json<WorkflowSummary[]>(post("/api/workflows"));
    assert.deepEqual(
      workflows.map((workflow) => workflow.id),
      ["broken", "loop"],
    );
    const loop = workflows.find((workflow) => workflow.id === "loop");
    assert.equal(loop?.description, "构建与验收循环");
    assert.deepEqual(loop?.params, {
      project_dir: { default: "./app", description: "项目目录" },
    });
    assert.equal(loop?.latest_run?.run_id, "run-new");
    assert.equal(loop?.latest_run?.status, "failed");
    assert.equal(
      workflows.find((workflow) => workflow.id === "broken")?.latest_run,
      null,
    );
  });

  it("返回带默认值的定义；不合法、不存在、非法 id 时返回对应错误", async () => {
    const { post } = await createFixture();
    const workflow = await json<WorkflowDefinition>(post("/api/workflow", { id: "loop" }));
    assert.deepEqual(workflow.nodes[1], {
      id: "verify",
      skill: "verify-skill",
      branch: { passed: "$end", rework: "build" },
      outputs: { verdict: { path: "verdict", type: "directory", required: false } },
    });
    assert.deepEqual(workflow.nodes[0]?.outputs, {
      report: { path: "report.md", type: "file", required: true },
    });

    const broken = await post("/api/workflow", { id: "broken" });
    assert.equal(broken.status, 422);
    assert.equal((await json<ApiError>(broken)).error.code, "workflow_invalid");

    const missing = await post("/api/workflow", { id: "nope" });
    assert.equal(missing.status, 404);

    const invalid = await post("/api/workflow", { id: "../secret" });
    assert.equal(invalid.status, 400);

    const absent = await post("/api/workflow");
    assert.equal(absent.status, 400);
  });
});

describe("board runs api", () => {
  it("按工作流过滤并按创建时间倒序，跳过版本不兼容的 run", async () => {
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
      schema: 4,
    });

    const runs = await json<RunSummary[]>(post("/api/runs", { workflow_id: "loop" }));
    assert.deepEqual(
      runs.map((run) => [run.run_id, run.status, run.current_node]),
      [
        ["b", "active", "build"],
        ["a", "active", "build"],
      ],
    );
    assert.equal((await json<RunSummary[]>(post("/api/runs"))).length, 3);

    const unsupported = await post("/api/run", { run_id: "d" });
    assert.equal(unsupported.status, 422);
    assert.equal((await json<ApiError>(unsupported)).error.code, "run_unsupported");
    assert.equal((await post("/api/run", { run_id: "missing" })).status, 404);
    assert.equal((await post("/api/run", { run_id: "../x" })).status, 400);
  });

  it("按有效时间线派生节点状态：作废 step 不计入，产物取最近一次完成", async () => {
    const { root, post } = await createFixture();
    const report = (n: number) => ({
      report: { path: `/abs/${n}/report.md`, type: "file" },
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

    const run = await json<RunDetail>(post("/api/run", { run_id: "loop-run" }));
    assert.equal(run.status, "active");
    assert.equal(run.current_node, "build");
    assert.equal(run.steps.length, 5);
    assert.equal(run.workflow.nodes.length, 2);
    assert.deepEqual(run.nodes.build, {
      status: "waiting",
      visits: 2,
      question: "用哪个框架？",
      outputs: report(1),
    });
    assert.deepEqual(run.nodes.verify, {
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

    assert.equal((await json<RunDetail>(post("/api/run", { run_id: "done" }))).status, "succeeded");
    const fresh = await json<RunDetail>(post("/api/run", { run_id: "fresh" }));
    assert.deepEqual(fresh.nodes.verify, { status: "idle", visits: 0, outputs: {} });
  });
});

describe("board notify", () => {
  it("只广播本工作区的通知，非法请求返回 400", async () => {
    const { root, request, events } = await createFixture();
    const received: RunChangedEvent[] = [];
    events.subscribe((event) => received.push(event));

    const post = (body: unknown) =>
      request("/api/notify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });

    assert.equal((await post({ workspace_root: root, run_id: "r-1" })).status, 204);
    assert.equal(
      (await post({ workspace_root: path.join(root, "elsewhere"), run_id: "r-2" })).status,
      204,
    );
    assert.equal((await post({ workspace_root: root, run_id: "../x" })).status, 400);
    assert.equal((await post({ run_id: "r-3" })).status, 400);

    assert.deepEqual(received, [{ run_id: "r-1" }]);
  });

  it("未知接口与旧 GET 形式都返回 404", async () => {
    const { request, post } = await createFixture();
    assert.equal((await request("/api/unknown")).status, 404);
    assert.equal((await post("/api/unknown")).status, 404);
    // 接口改为 POST 后，GET 不再命中
    assert.equal((await request("/api/workspace")).status, 404);
  });
});
