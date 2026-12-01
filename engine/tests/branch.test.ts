import { describe, expect, it } from "vitest";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { startRun } from "../src/core/commands.js";
import { EngineAction } from "../src/protocol.js";
import type { RunState } from "../src/state/schema.js";
import { resolveInputs } from "../src/workflow/inputs.js";
import { workflowFilePath, act, envFor, start, readRunState, createFixture, startBranchWorkflow, startNestedBranchWorkflow, createBranchFixture, createNestedBranchFixture } from "./fixture.js";

describe("branch scheduling", () => {
  it("executes one branch, skips the sibling subgraph, and reaches the join", async () => {
    const root = await createBranchFixture();
    const first = await startBranchWorkflow(root);
    expect(first.action).toBe(EngineAction.EXECUTE_NODE);
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the start node");
    expect(first.node_id).toBe("start");

    const decisionReady = await act(root, first.run_id, "start", { "seed.md": "# Seed\n" }, {
      status: "completed",
    });
    expect(decisionReady.action).toBe(EngineAction.EXECUTE_NODE);
    if (decisionReady.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the decision node");
    expect(decisionReady.node_id).toBe("decide");
    expect(await readFile(decisionReady.context_path, "utf8")).toContain(
      "branches:\n  - approved\n  - revise",
    );

    const leftReady = await act(root, first.run_id, "decide", {}, {
      status: "completed",
      branch: "approved",
    });
    expect(leftReady.action).toBe(EngineAction.EXECUTE_NODE);
    if (leftReady.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the approved branch");
    expect(leftReady.node_id).toBe("left");

    const branchState = await readRunState(root, first.run_id);
    expect(branchState.nodes.decide).toMatchObject({
      status: "completed",
      branch: "approved",
    });
    expect(branchState.nodes.right?.status).toBe("skipped");
    expect(branchState.nodes.right_leaf?.status).toBe("skipped");

    const leftLeafReady = await act(root, first.run_id, "left", {}, {
      status: "completed",
    });
    expect(leftLeafReady.action).toBe(EngineAction.EXECUTE_NODE);
    if (leftLeafReady.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the left leaf");
    expect(leftLeafReady.node_id).toBe("left_leaf");

    const mergeReady = await act(
      root,
      first.run_id,
      "left_leaf",
      { "report.md": "# Approved\n" },
      { status: "completed" },
    );
    expect(mergeReady.action).toBe(EngineAction.EXECUTE_NODE);
    if (mergeReady.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the merge node");
    expect(mergeReady.node_id).toBe("merge");

    // merge 是 XOR-join：只引用支配它的 start 产物（恒定可用），不硬依赖任一分支产物。
    const mergeContext = await readFile(mergeReady.context_path, "utf8");
    expect(mergeContext).toContain("seed:");
    expect(mergeContext).toContain("seed.md");

    const finalReady = await act(root, first.run_id, "merge", {}, {
      status: "completed",
    });
    expect(finalReady.action).toBe(EngineAction.EXECUTE_NODE);
    if (finalReady.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the final node");
    expect(finalReady.node_id).toBe("final");

    const final = await act(root, first.run_id, "final", {}, { status: "completed" });
    expect(final.action).toBe(EngineAction.RUN_SUCCEEDED);
    if (final.action !== EngineAction.RUN_SUCCEEDED) throw new Error("Expected success");
    expect(Object.keys(final.outputs)).toEqual(["start.seed", "left_leaf.report"]);
  });

  it("skips multiple unchosen paths that rejoin before propagating downstream", async () => {
    const root = await createFixture();
    await writeFile(
      workflowFilePath(root, "multi-skip"),
      `id: multi-skip
nodes:
  - id: select
    skill: webapp-solution-review
    branch:
      chosen: selected
      other_a: skipped_a
      other_b: skipped_b
    outputs: {}
  - id: selected
    skill: webapp-build
    next: merge
    outputs: {}
  - id: skipped_a
    skill: webapp-build
    next: dead_merge
    outputs: {}
  - id: skipped_b
    skill: webapp-build
    next: dead_merge
    outputs: {}
  - id: dead_merge
    skill: webapp-verify
    next: dead_leaf
    outputs: {}
  - id: dead_leaf
    skill: webapp-verify
    next: merge
    outputs: {}
  - id: merge
    skill: webapp-verify
    outputs: {}
`,
      "utf8",
    );

    const first = await startRun(envFor(root), { workflow: "multi-skip" });
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the decision");
    expect(first.node_id).toBe("select");

    const selected = await act(root, first.run_id, "select", {}, {
      status: "completed",
      branch: "chosen",
    });
    if (selected.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the chosen branch");
    expect(selected.node_id).toBe("selected");

    const state = await readRunState(root, first.run_id);
    expect(state.nodes.skipped_a?.status).toBe("skipped");
    expect(state.nodes.skipped_b?.status).toBe("skipped");
    expect(state.nodes.dead_merge?.status).toBe("skipped");
    expect(state.nodes.dead_leaf?.status).toBe("skipped");
    expect(state.nodes.merge?.status).toBe("pending");

    const merge = await act(root, first.run_id, "selected", {}, {
      status: "completed",
    });
    if (merge.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the join");
    expect(merge.node_id).toBe("merge");
  });

  it("resolves a skipped node reference to null and reports embedding it in a string", () => {
    const state = {
      params: {},
      nodes: {
        approved: {
          status: "completed",
          outputs: { report: { path: "/abs/report.md", type: "file" } },
        },
        revised: { status: "skipped", outputs: {} },
      },
    } as unknown as RunState;

    const resolved = resolveInputs(
      {
        approved_report: "${nodes.approved.outputs.report}",
        revised_report: "${nodes.revised.outputs.report}",
      },
      state,
    );
    expect(resolved).toEqual({
      ok: true,
      inputs: {
        approved_report: "/abs/report.md",
        revised_report: null,
      },
    });
    if (!resolved.ok) throw new Error("Expected inputs to resolve");

    const embedded = resolveInputs(
      { mixed: "see ${nodes.revised.outputs.report}" },
      state,
    );
    expect(embedded).toEqual({
      ok: false,
      issues: [expect.stringContaining("Cannot embed output from a skipped node")],
    });
    if (embedded.ok) throw new Error("Expected embedding the skipped output to fail");
  });

  it("validates branch selection on branch nodes", async () => {
    const root = await createBranchFixture();
    const first = await startBranchWorkflow(root);
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the start node");
    const decisionReady = await act(root, first.run_id, "start", { "seed.md": "# Seed\n" }, {
      status: "completed",
    });
    if (decisionReady.action !== EngineAction.EXECUTE_NODE) {
      throw new Error("Expected the decision node");
    }

    await expect(
      act(root, first.run_id, "decide", {}, { status: "completed" }),
    ).rejects.toThrow("must report a branch");
    await expect(
      act(root, first.run_id, "decide", {}, {
        status: "completed",
        branch: "missing",
      }),
    ).rejects.toThrow('Unknown branch "missing"');
    // 非 completed 上报不读 branch：带了也只按 waiting 处理，不会选中分支。
    const waiting = await act(root, first.run_id, "decide", {}, {
      status: "waiting",
      question: "Choose a branch",
      branch: "approved",
    });
    expect(waiting.action).toBe(EngineAction.REQUEST_INPUT);
    expect((await readRunState(root, first.run_id)).nodes.decide?.branch).toBeUndefined();

    const leftReady = await act(root, first.run_id, "decide", {}, {
      status: "completed",
      branch: "approved",
    });
    expect(leftReady.action).toBe(EngineAction.EXECUTE_NODE);
    if (leftReady.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the left node");

    // 非分支节点不读 branch：带了也照常完成，且不记录到 run.json。
    await act(root, first.run_id, "left", {}, {
      status: "completed",
      branch: "approved",
    });
    expect((await readRunState(root, first.run_id)).nodes.left).toMatchObject({
      status: "completed",
    });
    expect((await readRunState(root, first.run_id)).nodes.left?.branch).toBeUndefined();
  });

  it("rejects an invalid branch before touching state even when outputs are missing", async () => {
    const root = await createBranchFixture();
    await writeFile(
      workflowFilePath(root, "branch"),
      `id: branch
nodes:
  - id: start
    skill: webapp-requirements
    next: decide
    outputs: {}
  - id: decide
    skill: webapp-solution-review
    branch:
      approved: left
      revise: right
    outputs:
      plan:
        path: plan.md
        type: file
  - id: left
    skill: webapp-build
    outputs: {}
  - id: right
    skill: webapp-build
    outputs: {}
`,
      "utf8",
    );

    const first = await startBranchWorkflow(root);
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the start node");
    const decisionReady = await act(root, first.run_id, "start", {}, { status: "completed" });
    if (decisionReady.action !== EngineAction.EXECUTE_NODE) {
      throw new Error("Expected the decision node");
    }

    const runPath = path.join(root, ".workflow", "runs", first.run_id, "run.json");
    const before = await readFile(runPath, "utf8");

    // plan.md 缺失本应让节点失败，但非法分支属于调用无效，必须优先抛出且不写状态。
    await expect(
      act(root, first.run_id, "decide", {}, { status: "completed", branch: "missing" }),
    ).rejects.toThrow('Unknown branch "missing"');
    expect(await readFile(runPath, "utf8")).toBe(before);
  });

  it("resolves nested branches and only activates the fully selected path", async () => {
    const root = await createNestedBranchFixture();
    const first = await startNestedBranchWorkflow(root);
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the start node");
    const outerReady = await act(root, first.run_id, "start", {}, {
      status: "completed",
    });
    if (outerReady.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the outer decision");
    expect(outerReady.node_id).toBe("outer");

    const innerReady = await act(root, first.run_id, "outer", {}, {
      status: "completed",
      branch: "approved",
    });
    if (innerReady.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the inner decision");
    expect(innerReady.node_id).toBe("inner");

    const fastReady = await act(root, first.run_id, "inner", {}, {
      status: "completed",
      branch: "fast",
    });
    if (fastReady.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the fast branch");
    expect(fastReady.node_id).toBe("fast");

    const fastLeafReady = await act(root, first.run_id, "fast", {}, {
      status: "completed",
    });
    if (fastLeafReady.action !== EngineAction.EXECUTE_NODE) {
      throw new Error("Expected the fast leaf");
    }
    expect(fastLeafReady.node_id).toBe("fast_leaf");

    const mergeReady = await act(
      root,
      first.run_id,
      "fast_leaf",
      { "report.md": "# Fast\n" },
      { status: "completed" },
    );
    expect(mergeReady.action).toBe(EngineAction.EXECUTE_NODE);
    if (mergeReady.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the merge node");
    expect(mergeReady.node_id).toBe("merge");

    const state = await readRunState(root, first.run_id);
    expect(state.nodes.full?.status).toBe("skipped");
    expect(state.nodes.full_leaf?.status).toBe("skipped");
    expect(state.nodes.merge?.status).toBe("running");
  });
});
