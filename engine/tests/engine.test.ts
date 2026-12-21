import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import YAML from "yaml";
import { parseNodeReport } from "../src/cli/parse.ts";
import { advanceRun } from "../src/orchestration/commands/advance.ts";
import { answerRun } from "../src/orchestration/commands/answer.ts";
import { startRun } from "../src/orchestration/commands/start.ts";
import type { NodeContext } from "../src/protocol/context.ts";
import { EngineAction, type ExecuteNode } from "../src/protocol/commands.ts";
import { ErrorCode } from "../src/protocol/errors.ts";
import {
  BRANCH,
  LINEAR,
  LOOP,
  act,
  answer,
  createRoot,
  envFor,
  expectExecute,
  expectRequest,
  proceed,
  readState,
  retry,
  runDir,
  start,
  writeOutputs,
  writeWorkflow,
} from "./fixture.ts";

const PLAN_FILES = { "plan.md": "# Plan", "notes/a.md": "note" };

async function readContext(handoff: { context_path: string }): Promise<NodeContext> {
  return YAML.parse(await readFile(handoff.context_path, "utf8")) as NodeContext;
}

/** 跑完 LINEAR 的 plan，返回 build 的交接。 */
async function reachBuild(root: string): Promise<ExecuteNode> {
  const plan = expectExecute(await start(root, "linear"), "plan");
  return expectExecute(await act(root, plan, PLAN_FILES), "build");
}

describe("linear run", () => {
  it("runs to success and summarizes the latest outputs", async () => {
    const root = await createRoot({ linear: LINEAR });
    const plan = expectExecute(await start(root, "linear"), "plan");
    expect(plan.ticket).toBe("1.0");

    const context = await readContext(plan);
    expect(context).toMatchObject({
      workflow: "linear",
      node: { id: "plan", skill: "planner" },
      step: 1,
      workspace_root: root,
      output_directory: plan.output_directory,
      inputs: { project_dir: "./app" },
      branches: [],
      interactions: [],
    });

    const build = expectExecute(await act(root, plan, PLAN_FILES), "build");
    expect((await readContext(build)).inputs.plan).toBe(path.join(plan.output_directory, "plan.md"));

    const verify = expectExecute(await act(root, build, { "report.md": "ok" }), "verify");
    expect((await readContext(verify)).inputs).toEqual({
      report: path.join(build.output_directory, "report.md"),
      extra: null,
    });

    const done = await act(root, verify, { "verification.md": "pass" });
    expect(done).toMatchObject({ action: EngineAction.RUN_SUCCEEDED, run_id: plan.run_id });
    expect(Object.keys(done.action === EngineAction.RUN_SUCCEEDED ? done.outputs : {}).sort()).toEqual([
      "build.report",
      "plan.notes",
      "plan.plan",
      "verify.verification",
    ]);
    expect(await proceed(root, plan.run_id)).toEqual(done);
  });

  it("passes optional outputs on when they exist", async () => {
    const root = await createRoot({ linear: LINEAR });
    const build = await reachBuild(root);
    const verify = expectExecute(
      await act(root, build, { "report.md": "ok", "extra.md": "more" }),
      "verify",
    );
    expect((await readContext(verify)).inputs.extra).toBe(path.join(build.output_directory, "extra.md"));
  });

  it("fails the run when required outputs are missing", async () => {
    const root = await createRoot({ linear: LINEAR });
    const plan = expectExecute(await start(root, "linear"), "plan");
    const failed = await act(root, plan, { "plan.md": "# Plan" });
    expect(failed).toMatchObject({
      action: EngineAction.RUN_FAILED,
      node_id: "plan",
      error: `Missing output "notes" at notes`,
    });
    expect(await proceed(root, plan.run_id)).toEqual(failed);
  });

  it("fails the run when the node reports failure", async () => {
    const root = await createRoot({ linear: LINEAR });
    const plan = expectExecute(await start(root, "linear"), "plan");
    const failed = await act(root, plan, {}, { status: "failed", error: "no network" });
    expect(failed).toMatchObject({ action: EngineAction.RUN_FAILED, error: "no network" });
  });

  it("replays the running node on continue without changing state", async () => {
    const root = await createRoot({ linear: LINEAR });
    const build = await reachBuild(root);
    const before = await readState(root, build.run_id);
    expect(await proceed(root, build.run_id)).toEqual(build);
    expect(await readState(root, build.run_id)).toEqual(before);
  });

  it("rejects missing, stale and reused tickets without touching state", async () => {
    const root = await createRoot({ linear: LINEAR });
    const plan = expectExecute(await start(root, "linear"), "plan");
    await act(root, plan, PLAN_FILES);
    const before = await readState(root, plan.run_id);

    const report = parseNodeReport({ status: "completed" });
    await expect(
      advanceRun(envFor(root), { runId: plan.run_id, report }),
    ).rejects.toMatchObject({ code: ErrorCode.INVALID_INPUT });
    await expect(
      advanceRun(envFor(root), { runId: plan.run_id, ticket: plan.ticket, report }),
    ).rejects.toMatchObject({ code: ErrorCode.STALE_TICKET });
    expect(await readState(root, plan.run_id)).toEqual(before);
  });

  it("keeps running from the snapshot after the workflow file changes", async () => {
    const root = await createRoot({ linear: LINEAR });
    const plan = expectExecute(await start(root, "linear"), "plan");
    await writeWorkflow(root, "linear", "id: linear\nnodes: broken\n");
    expectExecute(await act(root, plan, PLAN_FILES), "build");
  });

  it("records the workspace root once at start", async () => {
    const root = await createRoot({ linear: LINEAR });
    const plan = expectExecute(await start(root, "linear"), "plan");
    await writeOutputs(plan, PLAN_FILES);
    const build = expectExecute(
      await advanceRun(
        { ...envFor(root), workspaceRoot: "/somewhere/else" },
        { runId: plan.run_id, ticket: plan.ticket, report: parseNodeReport({ status: "completed" }) },
      ),
      "build",
    );
    expect((await readContext(build)).workspace_root).toBe(root);
  });
});

describe("external skill context", () => {
  const CHART = `id: chart
nodes:
  - id: render
    skill: kw-chart-render
    skill_dependencies: [antv-g2-chart]
    outputs:
      chart: { path: chart.md }
`;

  it("rejects missing external skills and exposes resolved paths in context", async () => {
    const root = await createRoot({ chart: CHART });
    await expect(start(root, "chart")).rejects.toThrow(/missing external skill "antv-g2-chart"/);

    const externalDir = path.join(root, ".agents", "skills", "antv-g2-chart");
    await mkdir(externalDir, { recursive: true });
    await writeFile(path.join(externalDir, "SKILL.md"), "# external\n");
    const render = expectExecute(await start(root, "chart"), "render");
    expect((await readContext(render)).skill_dependencies).toEqual([
      { name: "antv-g2-chart", path: externalDir },
    ]);

    const asked = expectRequest(
      await act(root, render, {}, { status: "waiting", question: "which data?" }),
      "render",
    );
    const resumed = expectExecute(await answer(root, asked, "sales"), "render");
    expect((await readContext(resumed)).skill_dependencies).toEqual([
      { name: "antv-g2-chart", path: externalDir },
    ]);
    expect(await act(root, resumed, { "chart.md": "chart" })).toMatchObject({
      action: EngineAction.RUN_SUCCEEDED,
    });
  });

  it("fails dispatch when an external skill becomes unavailable", async () => {
    const root = await createRoot({
      two: `id: two
nodes:
  - id: first
    skill: kw-two-first
    next: second
  - id: second
    skill: kw-two-second
    skill_dependencies: [antv-g2-chart]
`,
    });
    const externalDir = path.join(root, ".agents", "skills", "antv-g2-chart");
    await mkdir(externalDir, { recursive: true });
    await writeFile(path.join(externalDir, "SKILL.md"), "# external\n");
    const first = expectExecute(await start(root, "two"), "first");
    await rm(externalDir, { recursive: true, force: true });

    const failed = await act(root, first);
    expect(failed).toMatchObject({
      action: EngineAction.RUN_FAILED,
      node_id: "second",
      error: expect.stringMatching(/unavailable external skill.*antv-g2-chart/),
    });
  });
});

describe("start", () => {
  it("records the trimmed run title in run.json", async () => {
    const root = await createRoot({ linear: LINEAR });
    const plan = expectExecute(await start(root, "linear", undefined, "  生成周报  "), "plan");
    expect((await readState(root, plan.run_id)).title).toBe("生成周报");
  });

  it("rejects blank and multi-line titles", async () => {
    const root = await createRoot({ linear: LINEAR });
    await expect(startRun(envFor(root), { workflow: "linear", title: "  " })).rejects.toMatchObject({
      code: ErrorCode.INVALID_INPUT,
    });
    await expect(
      startRun(envFor(root), { workflow: "linear", title: "第一行\n第二行" }),
    ).rejects.toMatchObject({ code: ErrorCode.INVALID_INPUT });
  });

  it("rejects unknown workflows, missing skills and missing params", async () => {
    const root = await createRoot({
      linear: LINEAR,
      needs: "id: needs\nparams:\n  token: { required: true }\nnodes:\n  - id: a\n    skill: s\n",
    });
    await expect(start(root, "ghost")).rejects.toMatchObject({ code: ErrorCode.NOT_FOUND });
    await expect(start(root, "needs")).rejects.toMatchObject({ code: ErrorCode.INVALID_INPUT });
    await expect(
      startRun(
        { ...envFor(root), skillExists: (skill) => skill !== "builder" },
        { workflow: "linear", title: "测试 run" },
      ),
    ).rejects.toThrow(/missing skill "builder"/);
    expect(existsSync(path.join(root, "home", "runs"))).toBe(false);
  });

  it("fails the entry step when a nested parameter path is absent", async () => {
    const root = await createRoot({
      nested: `id: nested
params:
  config: { default: { a: 1 } }
nodes:
  - id: a
    skill: s
    inputs:
      b: \${params.config.b}
`,
    });
    expect(await start(root, "nested")).toMatchObject({
      action: EngineAction.RUN_FAILED,
      node_id: "a",
      error: "Input ${params.config.b} has no value",
    });
  });
});

describe("branches and loops", () => {
  it("follows the selected branch and joins", async () => {
    const root = await createRoot({ branch: BRANCH });
    const decide = expectExecute(await start(root, "branch"), "decide");
    expect((await readContext(decide)).branches).toEqual(["left", "right"]);

    await expect(act(root, decide, { "decision.md": "x" })).rejects.toMatchObject({
      code: ErrorCode.INVALID_INPUT,
    });
    await expect(
      act(root, decide, { "decision.md": "x" }, { status: "completed", branch: "up" }),
    ).rejects.toThrow(/Unknown branch "up"/);

    const right = expectExecute(
      await act(root, decide, { "decision.md": "x" }, { status: "completed", branch: "right" }),
      "right",
    );
    const merge = expectExecute(await act(root, right), "merge");
    expect(await act(root, merge)).toMatchObject({ action: EngineAction.RUN_SUCCEEDED });
    const state = await readState(root, decide.run_id);
    expect(state.steps.map((step) => step.node)).toEqual(["decide", "right", "merge"]);
    expect(state.steps[0]?.branch).toBe("right");
  });

  it("loops with optional references to the previous iteration", async () => {
    const root = await createRoot({ loop: LOOP });
    const draft = expectExecute(await start(root, "loop"), "draft");
    const review1 = expectExecute(await act(root, draft, { "doc.md": "v1" }), "review");
    expect((await readContext(review1)).inputs.fix).toBeNull();

    const fix1 = expectExecute(
      await act(root, review1, { "review.md": "r1" }, { status: "completed", branch: "revise" }),
      "fix",
    );
    expect((await readContext(fix1)).inputs).toEqual({
      review: path.join(review1.output_directory, "review.md"),
      previous: null,
    });

    const review2 = expectExecute(await act(root, fix1, { "patch.md": "p1" }), "review");
    expect((await readContext(review2)).inputs.fix).toBe(path.join(fix1.output_directory, "patch.md"));
    expect(review2.output_directory).not.toBe(review1.output_directory);

    const fix2 = expectExecute(
      await act(root, review2, { "review.md": "r2" }, { status: "completed", branch: "revise" }),
      "fix",
    );
    expect((await readContext(fix2)).inputs).toEqual({
      review: path.join(review2.output_directory, "review.md"),
      previous: path.join(fix1.output_directory, "patch.md"),
    });

    const review3 = expectExecute(await act(root, fix2, { "patch.md": "p2" }), "review");
    const done = await act(root, review3, { "review.md": "ok" }, { status: "completed", branch: "approved" });
    expect(done).toMatchObject({ action: EngineAction.RUN_SUCCEEDED });
    expect(done.action === EngineAction.RUN_SUCCEEDED && done.outputs["review.review"]?.path).toBe(
      path.join(review3.output_directory, "review.md"),
    );
    expect((await readState(root, draft.run_id)).steps).toHaveLength(6);
  });

  it("stops the loop at max_visits and lets retry grant one more visit", async () => {
    const root = await createRoot({
      loop: LOOP.replace("  - id: fix\n", "  - id: fix\n    max_visits: 2\n"),
    });
    const revise = { status: "completed", branch: "revise" };
    const draft = expectExecute(await start(root, "loop"), "draft");
    let review = expectExecute(await act(root, draft, { "doc.md": "v1" }), "review");
    for (let round = 1; round <= 2; round += 1) {
      const fix = expectExecute(await act(root, review, { "review.md": `r${round}` }, revise), "fix");
      review = expectExecute(await act(root, fix, { "patch.md": `p${round}` }), "review");
    }

    const limited = await act(root, review, { "review.md": "r3" }, revise);
    expect(limited).toMatchObject({
      action: EngineAction.RUN_FAILED,
      node_id: "fix",
      error: 'Node "fix" reached max_visits (2); retry it to allow one more visit',
    });
    expect(limited.action === EngineAction.RUN_FAILED && limited.outputs["review.review"]).toBeTruthy();
    expect(await proceed(root, draft.run_id)).toEqual(limited);

    const fix3 = expectExecute(await retry(root, draft.run_id, "fix"), "fix");
    review = expectExecute(await act(root, fix3, { "patch.md": "p3" }), "review");
    expect(await act(root, review, { "review.md": "r4" }, revise)).toMatchObject({
      action: EngineAction.RUN_FAILED,
      node_id: "fix",
    });
  });
});

describe("waiting and answers", () => {
  it("records questions and answers and exposes them in the context", async () => {
    const root = await createRoot({ linear: LINEAR });
    const plan = expectExecute(await start(root, "linear"), "plan");
    const asked = expectRequest(
      await act(root, plan, { "plan.md": "draft" }, { status: "waiting", question: "Which stack?" }),
      "plan",
    );
    expect(asked).toMatchObject({ question: "Which stack?", ticket: "1.0" });
    const waiting = await readState(root, plan.run_id);
    expect(waiting.steps[0]?.outputs).toEqual({
      plan: { path: path.join(plan.output_directory, "plan.md"), type: "file" },
    });
    expect(await proceed(root, plan.run_id)).toEqual(asked);

    await expect(
      act(root, plan, PLAN_FILES, { status: "completed" }),
    ).rejects.toMatchObject({ code: ErrorCode.INVALID_STATE });

    const resumed = expectExecute(await answer(root, asked, "React"), "plan");
    expect(resumed.ticket).toBe("1.1");
    expect(resumed.output_directory).toBe(plan.output_directory);
    expect(existsSync(path.join(plan.output_directory, "plan.md"))).toBe(true);
    expect((await readContext(resumed)).interactions).toEqual([
      { question: "Which stack?", answer: "React" },
    ]);

    await expect(answer(root, asked, "again")).rejects.toMatchObject({
      code: ErrorCode.STALE_TICKET,
    });
    expectExecute(await act(root, resumed, PLAN_FILES), "build");
  });

  it("records artifacts reported together with a failure", async () => {
    const root = await createRoot({ linear: LINEAR });
    const plan = expectExecute(await start(root, "linear"), "plan");
    await act(root, plan, { "plan.md": "draft" }, { status: "failed", error: "boom" });
    const state = await readState(root, plan.run_id);
    expect(state.steps[0]).toMatchObject({
      status: "failed",
      outputs: { plan: { path: path.join(plan.output_directory, "plan.md"), type: "file" } },
    });
  });

  it("rejects answers while the node is running", async () => {
    const root = await createRoot({ linear: LINEAR });
    const plan = expectExecute(await start(root, "linear"), "plan");
    await expect(
      answerRun(envFor(root), { runId: plan.run_id, ticket: plan.ticket, answer: "x" }),
    ).rejects.toMatchObject({ code: ErrorCode.INVALID_STATE });
  });
});

describe("retry", () => {
  it("rewinds the timeline and only references regenerated outputs", async () => {
    const root = await createRoot({ linear: LINEAR });
    const build = await reachBuild(root);
    const verify = expectExecute(await act(root, build, { "report.md": "v1" }), "verify");
    await act(root, verify, {}, { status: "failed", error: "bad report" });

    const rebuilt = expectExecute(await retry(root, build.run_id, "build"), "build");
    expect(rebuilt.ticket).toBe("4.0");
    expect(rebuilt.output_directory).not.toBe(build.output_directory);
    expect(existsSync(path.join(build.output_directory, "report.md"))).toBe(true);

    const state = await readState(root, build.run_id);
    expect(state.steps.map((step) => [step.node, step.superseded_by])).toEqual([
      ["plan", undefined],
      ["build", 4],
      ["verify", 4],
      ["build", undefined],
    ]);

    const verify2 = expectExecute(await act(root, rebuilt, { "report.md": "v2" }), "verify");
    expect((await readContext(verify2)).inputs.report).toBe(
      path.join(rebuilt.output_directory, "report.md"),
    );
  });

  it("can retry the running node and nodes of a finished run", async () => {
    const root = await createRoot({ linear: LINEAR });
    const plan = expectExecute(await start(root, "linear"), "plan");
    const again = expectExecute(await retry(root, plan.run_id, "plan"), "plan");
    expect(again.ticket).toBe("2.0");

    const failed = await act(root, again, {}, { status: "failed", error: "x" });
    expect(failed.action).toBe(EngineAction.RUN_FAILED);
    expectExecute(await retry(root, plan.run_id, "plan"), "plan");
  });

  it("rejects unknown nodes and nodes that have not run", async () => {
    const root = await createRoot({ linear: LINEAR });
    const plan = expectExecute(await start(root, "linear"), "plan");
    await expect(retry(root, plan.run_id, "ghost")).rejects.toMatchObject({
      code: ErrorCode.NOT_FOUND,
    });
    await expect(retry(root, plan.run_id, "verify")).rejects.toMatchObject({
      code: ErrorCode.INVALID_STATE,
    });
  });

  it("reports deleted upstream artifacts as corruption and recovers by retrying the producer", async () => {
    const root = await createRoot({ linear: LINEAR });
    const build = await reachBuild(root);
    const plan = (await readState(root, build.run_id)).steps[0];
    await rm(plan?.outputs?.plan?.path ?? "");

    await expect(retry(root, build.run_id, "build")).rejects.toMatchObject({
      code: ErrorCode.RUN_CORRUPTED,
      message: expect.stringMatching(/retry node "plan"/),
    });
    const replan = expectExecute(await retry(root, build.run_id, "plan"), "plan");
    expectExecute(await act(root, replan, PLAN_FILES), "build");
  });
});

describe("run integrity", () => {
  it("rejects old run schema versions", async () => {
    const root = await createRoot({ linear: LINEAR });
    const plan = expectExecute(await start(root, "linear"), "plan");
    const file = path.join(runDir(root, plan.run_id), "run.json");
    const state = JSON.parse(await readFile(file, "utf8"));
    state.schema = 3;
    await writeFile(file, JSON.stringify(state));
    await expect(proceed(root, plan.run_id)).rejects.toMatchObject({
      code: ErrorCode.RUN_CORRUPTED,
      message: expect.stringMatching(/schema/),
    });
  });

  it("rejects run.json without a title", async () => {
    const root = await createRoot({ linear: LINEAR });
    const plan = expectExecute(await start(root, "linear"), "plan");
    const file = path.join(runDir(root, plan.run_id), "run.json");
    const state = JSON.parse(await readFile(file, "utf8"));
    delete state.title;
    await writeFile(file, JSON.stringify(state));
    await expect(proceed(root, plan.run_id)).rejects.toMatchObject({
      code: ErrorCode.RUN_CORRUPTED,
      message: expect.stringMatching(/title/),
    });
  });

  it("refuses to load tampered timelines", async () => {
    const root = await createRoot({ linear: LINEAR });
    const build = await reachBuild(root);
    const file = path.join(runDir(root, build.run_id), "run.json");
    const state = JSON.parse(await readFile(file, "utf8"));
    state.steps.pop();
    await writeFile(file, JSON.stringify(state));
    await expect(proceed(root, build.run_id)).rejects.toMatchObject({
      code: ErrorCode.RUN_CORRUPTED,
      message: expect.stringMatching(/successor "build" never started/),
    });
  });

  it("reports unknown and malformed run ids", async () => {
    const root = await createRoot();
    await expect(proceed(root, "missing-run")).rejects.toMatchObject({ code: ErrorCode.NOT_FOUND });
    await expect(proceed(root, "../escape")).rejects.toMatchObject({
      code: ErrorCode.INVALID_INPUT,
    });
    await expect(retry(root, "missing-run", "a")).rejects.toMatchObject({
      code: ErrorCode.NOT_FOUND,
    });
  });

  it("serializes writers with a run lock and takes over stale locks", async () => {
    const root = await createRoot({ linear: LINEAR });
    const plan = expectExecute(await start(root, "linear"), "plan");
    const lock = path.join(runDir(root, plan.run_id), "run.lock");

    await writeFile(lock, String(process.pid));
    await expect(retry(root, plan.run_id, "plan")).rejects.toMatchObject({
      code: ErrorCode.RUN_LOCKED,
    });

    await writeFile(lock, "999999999");
    expectExecute(await retry(root, plan.run_id, "plan"), "plan");
    expect(existsSync(lock)).toBe(false);
  });
});
