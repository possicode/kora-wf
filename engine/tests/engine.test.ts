import { existsSync } from "node:fs";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  advanceRun,
  chooseWorkflow,
  continueRun,
  retryRun,
  startRun,
} from "../src/core/index.js";
import { main, parseNodeReport } from "../src/main.js";
import { EngineAction, type EngineEnv, nodeReportStatuses } from "../src/protocol.js";
import { artifactStateSchema, type RunState } from "../src/state/schema.js";
import { resolveInputs } from "../src/workflow/inputs.js";

const temporaryRoots: string[] = [];

const workflowFilePath = (root: string, name: string): string =>
  path.join(root, ".agents", "skills", "kora-wf", "workflows", `${name}.yaml`);

const workflowSkillRoot = (root: string): string =>
  path.join(root, ".agents", "skills", "kora-wf");

afterEach(async () => {
  delete process.env.KORA_WF_DATA_DIR;
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true })));
});

interface ReportInput {
  status: string;
  error?: string;
  question?: string;
  branch?: string;
}

describe("workflow engine", () => {
  it("keeps node statuses to one word and engine actions to two words", () => {
    expect(nodeReportStatuses.every((status) => /^[a-z]+$/.test(status))).toBe(true);
    expect(Object.values(EngineAction).every((action) => /^[a-z]+_[a-z]+$/.test(action))).toBe(true);
  });

  it("requires stored artifact paths to be absolute", () => {
    expect(() =>
      artifactStateSchema.parse({
        path: "output/requirements.md",
        type: "file",
      }),
    ).toThrow("Artifact path must be absolute");
  });

  it("pauses for both confirmations, resumes, then builds and verifies", async () => {
    const root = await createFixture();

    const first = await start(root);
    expect(first.action).toBe(EngineAction.EXECUTE_NODE);
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the first node to execute");
    expect(first.node_id).toBe("requirements");
    expect(first.output_directory).toContain(
      path.join(".workflow", "runs", first.run_id, "nodes", "requirements", "output"),
    );

    const context = await readFile(first.context_path, "utf8");
    expect(context).toContain("run_id:");
    expect(context).not.toContain("result_file");

    const paused = await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "waiting",
      question: "需求是否已经差不多？",
    });
    expect(paused.action).toBe(EngineAction.REQUEST_INPUT);
    if (paused.action !== EngineAction.REQUEST_INPUT) throw new Error("Expected input request");
    expect(paused).not.toHaveProperty("outputs");
    expect(paused.node_id).toBe("requirements");
    expect(paused.question).toBe("需求是否已经差不多？");

    const resumed = await proceed(root, first.run_id);
    expect(resumed.action).toBe(EngineAction.REQUEST_INPUT);
    if (resumed.action !== EngineAction.REQUEST_INPUT) throw new Error("Expected replayed input request");
    expect(resumed.node_id).toBe("requirements");
    expect(resumed.question).toBe("需求是否已经差不多？");

    const solutionReady = await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "completed",
    });
    expect(solutionReady.action).toBe(EngineAction.EXECUTE_NODE);
    if (solutionReady.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the solution node");
    expect(solutionReady.node_id).toBe("solution");

    const approval = await act(root, first.run_id, "solution", solutionFiles(), {
      status: "waiting",
      question: "是否确认方案通过？",
    });
    expect(approval.action).toBe(EngineAction.REQUEST_INPUT);

    const resumedSolution = await proceed(root, first.run_id);
    expect(resumedSolution.action).toBe(EngineAction.REQUEST_INPUT);
    if (resumedSolution.action !== EngineAction.REQUEST_INPUT) {
      throw new Error("Expected replayed input request");
    }
    expect(resumedSolution.node_id).toBe("solution");
    expect(resumedSolution.question).toBe("是否确认方案通过？");
    const buildReady = await act(root, first.run_id, "solution", solutionFiles(), {
      status: "completed",
    });
    expect(buildReady.action).toBe(EngineAction.EXECUTE_NODE);
    if (buildReady.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the build node");
    expect(buildReady.node_id).toBe("build");
    const verifyReady = await act(root, first.run_id, "build", buildFiles(), {
      status: "completed",
    });
    expect(verifyReady.action).toBe(EngineAction.EXECUTE_NODE);
    if (verifyReady.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the verify node");
    expect(verifyReady.node_id).toBe("verify");
    const final = await act(root, first.run_id, "verify", verifyFiles(), {
      status: "completed",
    });
    expect(final.action).toBe(EngineAction.REPORT_SUCCESS);
    if (final.action !== EngineAction.REPORT_SUCCESS) throw new Error("Expected workflow success");
    expect(final).not.toHaveProperty("project_dir");
    expect(Object.keys(final.outputs)).toEqual([
      "requirements.requirements",
      "requirements.fragments",
      "requirements.open_questions",
      "solution.solution",
      "build.build_report",
      "verify.verification",
    ]);
    for (const artifact of Object.values(final.outputs)) {
      expect(path.isAbsolute(artifact.path)).toBe(true);
    }

    const runState = JSON.parse(
      await readFile(
        path.join(root, ".workflow", "runs", first.run_id, "run.json"),
        "utf8",
      ),
    ) as { status: string };
    expect(runState.status).toBe("completed");
  });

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
    expect(final.action).toBe(EngineAction.REPORT_SUCCESS);
    if (final.action !== EngineAction.REPORT_SUCCESS) throw new Error("Expected success");
    expect(Object.keys(final.outputs)).toEqual(["start.seed", "left_leaf.report"]);
  });

  it("rejects workflows with more than one entry node", async () => {
    const root = await createFixture();
    await writeFile(
      workflowFilePath(root, "multiple-entries"),
      `id: multiple-entries
nodes:
  - id: first
    skill: webapp-requirements
    next: first_tail
    outputs: {}
  - id: second
    skill: webapp-requirements
    outputs: {}
  - id: first_tail
    skill: webapp-requirements
    outputs: {}
`,
      "utf8",
    );

    await expect(
      startRun(envFor(root), { workflow: "multiple-entries" }),
    ).rejects.toThrow(
      'Workflow control graph must have exactly one entry node; found "first", "second"',
    );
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

  it("selects a branch through the CLI", async () => {
    const root = await createBranchFixture();
    const first = await startBranchWorkflow(root);
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the start node");
    const decisionReady = await act(root, first.run_id, "start", { "seed.md": "# Seed\n" }, {
      status: "completed",
    });
    if (decisionReady.action !== EngineAction.EXECUTE_NODE) {
      throw new Error("Expected the decision node");
    }

    let stdout = "";
    const stdoutSpy = vi
      .spyOn(process.stdout, "write")
      .mockImplementation((chunk) => {
        stdout += String(chunk);
        return true;
      });
    const stderrSpy = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    try {
      const exitCode = await main(
        [
          "advance",
          first.run_id,
          "--node",
          "decide",
          "--revision",
          String(await readRevision(root, first.run_id)),
          "--status",
          "completed",
          "--branch",
          "approved",
        ],
        {
          workspaceRoot: root,
          skillRoot: workflowSkillRoot(root),
        },
      );
      expect(exitCode).toBe(0);
      const result = JSON.parse(stdout) as { action: string; node_id: string };
      expect(result.action).toBe(EngineAction.EXECUTE_NODE);
      expect(result.node_id).toBe("left");
    } finally {
      stdoutSpy.mockRestore();
      stderrSpy.mockRestore();
    }
  });

  it("retries a branch decision and rejects retrying a skipped branch", async () => {
    const root = await createBranchFixture();
    const first = await startBranchWorkflow(root);
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the start node");
    await act(root, first.run_id, "start", { "seed.md": "# Seed\n" }, { status: "completed" });
    await act(root, first.run_id, "decide", {}, {
      status: "completed",
      branch: "approved",
    });

    await expect(retryNode(root, first.run_id, "right")).rejects.toThrow(
      "outside the selected branch",
    );

    const retry = await retryNode(root, first.run_id, "decide");
    expect(retry.action).toBe(EngineAction.EXECUTE_NODE);
    if (retry.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the decision retry");
    expect(retry.node_id).toBe("decide");

    const retryState = await readRunState(root, first.run_id);
    expect(retryState.nodes.decide).toMatchObject({
      status: "running",
      attempt: 2,
    });
    expect(retryState.nodes.decide?.branch).toBeUndefined();
    expect(retryState.nodes.right?.status).toBe("pending");
    expect(retryState.nodes.right_leaf?.status).toBe("pending");
    expect(retryState.nodes.left?.status).toBe("pending");

    const rightReady = await act(root, first.run_id, "decide", {}, {
      status: "completed",
      branch: "revise",
    });
    expect(rightReady.action).toBe(EngineAction.EXECUTE_NODE);
    if (rightReady.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the revised branch");
    expect(rightReady.node_id).toBe("right");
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

  it("rejects next / branch declared together", async () => {
    const root = await createFixture();
    await writeFile(
      workflowFilePath(root, "both-edges"),
      `id: both-edges
nodes:
  - id: a
    skill: webapp-requirements
    next: b
    branch:
      x: b
      y: c
    outputs: {}
  - id: b
    skill: webapp-build
    outputs: {}
  - id: c
    skill: webapp-build
    outputs: {}
`,
      "utf8",
    );

    await expect(
      startRun(envFor(root), { workflow: "both-edges" }),
    ).rejects.toThrow("at most one of next / branch");
  });

  it("rejects duplicate branch targets", async () => {
    const root = await createFixture();
    await writeFile(
      workflowFilePath(root, "dup-branch"),
      `id: dup-branch
nodes:
  - id: a
    skill: webapp-requirements
    branch:
      x: b
      y: b
    outputs: {}
  - id: b
    skill: webapp-build
    outputs: {}
`,
      "utf8",
    );

    await expect(
      startRun(envFor(root), { workflow: "dup-branch" }),
    ).rejects.toThrow("branch targets must be unique");
  });

  it("rejects a control graph with a cycle", async () => {
    const root = await createFixture();
    await writeFile(
      workflowFilePath(root, "cyclic"),
      `id: cyclic
nodes:
  - id: a
    skill: webapp-requirements
    next: b
    outputs: {}
  - id: b
    skill: webapp-build
    next: a
    outputs: {}
`,
      "utf8",
    );

    await expect(
      startRun(envFor(root), { workflow: "cyclic" }),
    ).rejects.toThrow("cycle");
  });

  it("rejects a data dependency that does not dominate its consumer", async () => {
    const root = await createFixture();
    await writeFile(
      workflowFilePath(root, "bad-dominance"),
      `id: bad-dominance
nodes:
  - id: decide
    skill: webapp-solution-review
    branch:
      approved: left
      revise: right
    outputs: {}
  - id: left
    skill: webapp-build
    next: join
    outputs:
      report:
        path: report.md
        type: file
  - id: right
    skill: webapp-build
    next: join
    outputs: {}
  - id: join
    skill: webapp-verify
    inputs:
      report: \${nodes.left.outputs.report}
    outputs: {}
`,
      "utf8",
    );

    await expect(
      startRun(envFor(root), { workflow: "bad-dominance" }),
    ).rejects.toThrow("which may be skipped or run after join");
  });

  const twoNodes = (sourceOutputs: string[], consumerInputs: string[]): string[] => [
    "  - id: a",
    "    skill: webapp-requirements",
    "    next: b",
    "    outputs:",
    ...sourceOutputs,
    "  - id: b",
    "    skill: webapp-build",
    ...(consumerInputs.length > 0 ? ["    inputs:", ...consumerInputs] : []),
    "    outputs: {}",
  ];
  const reportOutput = ["      report:", "        path: report.md"];

  it.each<[string, string[], string | RegExp]>([
    [
      "an input referencing its own node",
      [
        "  - id: a",
        "    skill: webapp-requirements",
        "    inputs:",
        "      self: ${nodes.a.outputs.report}",
        "    outputs:",
        ...reportOutput,
      ],
      'Node "a" input cannot reference its own output "report"',
    ],
    [
      "an input referencing an undeclared output",
      twoNodes(reportOutput, ["      x: ${nodes.a.outputs.typo}"]),
      'Node "b" input references undeclared output "a.typo"',
    ],
    [
      "an input referencing an undeclared parameter",
      twoNodes(reportOutput, ["      x: ${params.nope}"]),
      'Node "b" input references unknown parameter "nope"',
    ],
    [
      "an unknown template expression",
      twoNodes(reportOutput, ["      x: see ${nodes.a.report}"]),
      "Unknown workflow input expression: nodes.a.report",
    ],
    [
      "an output name outside the identifier rule",
      twoNodes(["      Report:", "        path: report.md"], ["      x: ${params.known}"]),
      /pattern/,
    ],
    [
      "an output path escaping the output directory",
      twoNodes(["      report:", "        path: nested/../../report.md"], []),
      "must stay inside the node output directory",
    ],
    [
      "an absolute output path",
      twoNodes(["      report:", "        path: /tmp/report.md"], []),
      "Output path must be relative",
    ],
    [
      "a misspelled output field",
      twoNodes(["      report:", "        path: report.md", "        tpye: directory"], []),
      /Unrecognized key.*tpye/s,
    ],
    [
      "overlapping output paths",
      twoNodes(
        [
          "      docs:",
          "        path: docs/",
          "        type: directory",
          "      index:",
          "        path: ./docs/index.md",
        ],
        [],
      ),
      /outputs \\?"docs\\?" and \\?"index\\?" have overlapping paths/,
    ],
  ])("rejects %s at load time", async (_label, nodes, message) => {
    const root = await createFixture();
    await writeFile(
      workflowFilePath(root, "invalid"),
      ["id: invalid", "params:", "  known:", "    default: x", "nodes:", ...nodes, ""].join("\n"),
      "utf8",
    );

    await expect(startRun(envFor(root), { workflow: "invalid" })).rejects.toThrow(message);
    expect(existsSync(path.join(root, ".workflow"))).toBe(false);
  });

  it("parses templates the same way at load time and at runtime", async () => {
    const root = await createFixture();
    await writeFile(
      workflowFilePath(root, "spaced"),
      [
        "id: spaced",
        "params:",
        "  name:",
        "    default: alpha",
        "nodes:",
        ...twoNodes(reportOutput, [
          "      report: ${ nodes.a.outputs.report }",
          '      label: "${params.name}-${ params.name }"',
        ]),
        "",
      ].join("\n"),
      "utf8",
    );

    const first = await startRun(envFor(root), { workflow: "spaced" });
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected node a");
    const next = await act(root, first.run_id, "a", { "report.md": "# R\n" }, {
      status: "completed",
    });
    if (next.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected node b");

    const context = await readFile(next.context_path, "utf8");
    expect(context).toContain(path.join("nodes", "a", "output", "report.md"));
    expect(context).toContain("label: alpha-alpha");
  });

  it("ignores extra arguments and unknown options in CLI commands", async () => {
    const root = await createFixture();
    const stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);

    try {
      const exitCode = await main(
        ["start", "test", "project_dir=./app", "--unknown", "value"],
        { workspaceRoot: root, skillRoot: workflowSkillRoot(root) },
      );
      expect(exitCode).toBe(0);
      expect(await main(["bogus"], { workspaceRoot: root, skillRoot: workflowSkillRoot(root) }))
        .toBe(1);
    } finally {
      stdout.mockRestore();
      stderr.mockRestore();
    }
  });

  it("uses the parameter values defined by the workflow", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the requirements node");

    const context = await readFile(first.context_path, "utf8");
    expect(context).toContain("project_dir: ./app");

    const runState = JSON.parse(
      await readFile(
        path.join(root, ".workflow", "runs", first.run_id, "run.json"),
        "utf8",
      ),
    ) as { params: Record<string, unknown> };
    expect(runState.params).toEqual({ project_dir: "./app" });
  });

  it("overrides workflow parameter defaults through start options", async () => {
    const root = await createFixture();
    const first = await startRun(envFor(root), { workflow: "test", params: { project_dir: "./custom-app" } });
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the requirements node");

    const context = await readFile(first.context_path, "utf8");
    expect(context).toContain("project_dir: ./custom-app");

    const runState = JSON.parse(
      await readFile(
        path.join(root, ".workflow", "runs", first.run_id, "run.json"),
        "utf8",
      ),
    ) as { params: Record<string, unknown> };
    expect(runState.params).toEqual({ project_dir: "./custom-app" });
  });

  it("accepts parameter overrides through the start command", async () => {
    const root = await createFixture();
    let stdout = "";
    const stdoutSpy = vi
      .spyOn(process.stdout, "write")
      .mockImplementation((chunk) => {
        stdout += String(chunk);
        return true;
      });
    const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);

    try {
      const exitCode = await main(
        ["start", "test", "--param", "project_dir=./cli-app"],
        {
          workspaceRoot: root,
          skillRoot: workflowSkillRoot(root),
        },
      );
      expect(exitCode).toBe(0);

      const first = JSON.parse(stdout) as { action: string; context_path: string };
      expect(first.action).toBe(EngineAction.EXECUTE_NODE);
      expect(await readFile(first.context_path, "utf8")).toContain(
        "project_dir: ./cli-app",
      );
    } finally {
      stdoutSpy.mockRestore();
      stderr.mockRestore();
    }
  });

  it("ignores parameter names not declared by the workflow", async () => {
    const root = await createFixture();
    const first = await startRun(envFor(root), {
      workflow: "test",
      params: { unknown: "value" },
    });
    expect((await readRunState(root, first.run_id)).params).not.toHaveProperty("unknown");
  });

  it("requires parameters declared without defaults", async () => {
    const root = await createFixture();
    await writeFile(
      workflowFilePath(root, "required"),
      [
        "id: required",
        "params:",
        "  project:",
        "    required: true",
        "    description: Project name",
        "nodes:",
        "  - id: requirements",
        "    skill: webapp-requirements",
        "    inputs:",
        "      project: ${params.project}",
        "    outputs: {}",
        "",
      ].join("\n"),
      "utf8",
    );

    await expect(
      startRun(envFor(root), { workflow: "required" }),
    ).rejects.toThrow("Missing required parameter: project");
    expect(existsSync(path.join(root, ".workflow"))).toBe(false);

    const first = await startRun(envFor(root), { workflow: "required", params: { project: "alpha" } });
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the requirements node");
    expect(await readFile(first.context_path, "utf8")).toContain("project: alpha");
  });

  it("rejects parameters that declare both default and required", async () => {
    const root = await createFixture();
    await writeFile(
      workflowFilePath(root, "invalid-param"),
      [
        "id: invalid-param",
        "params:",
        "  project:",
        "    default: alpha",
        "    required: true",
        "nodes:",
        "  - id: requirements",
        "    skill: webapp-requirements",
        "    outputs: {}",
        "",
      ].join("\n"),
      "utf8",
    );

    await expect(
      startRun(envFor(root), { workflow: "invalid-param" }),
    ).rejects.toThrow("Parameter cannot declare both default and required");
  });

  it("keeps current node state in one place", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the requirements node");

    await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "waiting",
      question: "第一轮问题",
    });

    const secondPause = await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "waiting",
      question: "第二轮问题",
    });
    expect(secondPause.action).toBe(EngineAction.REQUEST_INPUT);
    if (secondPause.action !== EngineAction.REQUEST_INPUT) {
      throw new Error("Expected second input request");
    }
    expect(secondPause.question).toBe("第二轮问题");

    await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "completed",
    });

    const runDir = path.join(root, ".workflow", "runs", first.run_id);
    const runState = JSON.parse(
      await readFile(path.join(runDir, "run.json"), "utf8"),
    ) as {
      current_node_id?: string;
      nodes: Record<
        string,
        {
          status: string;
          question?: string;
          outputs: Record<string, unknown>;
        }
      >;
    };
    expect(runState.nodes.requirements).toMatchObject({
      status: "completed",
    });
    expect(runState.nodes.requirements?.outputs).toHaveProperty("requirements");
    expect(runState.current_node_id).toBe("solution");
    expect(runState.nodes.solution?.status).toBe("running");
  });

  it("records node attempts and timing", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the requirements node");

    const runPath = path.join(root, ".workflow", "runs", first.run_id, "run.json");
    const initial = JSON.parse(await readFile(runPath, "utf8")) as {
      nodes: Record<
        string,
        {
          attempt: number;
          started_at?: string;
          finished_at?: string;
        }
      >;
    };
    expect(initial.nodes.requirements?.attempt).toBe(1);
    expect(initial.nodes.requirements?.started_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(initial.nodes.requirements?.finished_at).toBeUndefined();

    await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "waiting",
      question: "需求是否已经差不多？",
    });
    const waiting = JSON.parse(await readFile(runPath, "utf8")) as {
      nodes: Record<
        string,
        {
          attempt: number;
          finished_at?: string;
        }
      >;
    };
    expect(waiting.nodes.requirements?.attempt).toBe(1);
    expect(waiting.nodes.requirements?.finished_at).toBeUndefined();

    await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "completed",
    });
    const completed = JSON.parse(await readFile(runPath, "utf8")) as {
      nodes: Record<
        string,
        {
          attempt: number;
          finished_at?: string;
        }
      >;
    };
    expect(completed.nodes.requirements?.attempt).toBe(1);
    expect(completed.nodes.requirements?.finished_at).toMatch(
      /^\d{4}-\d{2}-\d{2}T/,
    );
  });

  it("starts a new attempt when an unfinished node is reissued", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the requirements node");

    const resumed = await proceed(root, first.run_id);
    expect(resumed.action).toBe(EngineAction.EXECUTE_NODE);
    if (resumed.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected a resumed node");
    expect(resumed.node_id).toBe("requirements");

    const runState = JSON.parse(
      await readFile(
        path.join(root, ".workflow", "runs", first.run_id, "run.json"),
        "utf8",
      ),
    ) as {
      nodes: Record<string, { attempt: number; started_at?: string }>;
    };
    expect(runState.nodes.requirements?.attempt).toBe(2);
    expect(runState.nodes.requirements?.started_at).toMatch(
      /^\d{4}-\d{2}-\d{2}T/,
    );
  });

  it("keeps the verification artifact when acceptance fails", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the requirements node");

    await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "completed",
    });

    await act(root, first.run_id, "solution", solutionFiles(), {
      status: "completed",
    });

    await act(root, first.run_id, "build", buildFiles(), {
      status: "completed",
    });

    const final = await act(root, first.run_id, "verify", verifyFiles(), {
      status: "failed",
      error: "Requirement REQ-001 does not match",
    });

    expect(final.action).toBe(EngineAction.REPORT_FAILURE);
    if (final.action !== EngineAction.REPORT_FAILURE) throw new Error("Expected workflow failure");
    expect(final).not.toHaveProperty("project_dir");
    expect(final.outputs["verify.verification"]).toBeDefined();
    expect(final.outputs["verify.verification"]?.path).toBe(
      path.join(
        root,
        ".workflow",
        "runs",
        first.run_id,
        "nodes",
        "verify",
        "output",
        "verification.md",
      ),
    );
    const failedState = JSON.parse(
      await readFile(path.join(root, ".workflow", "runs", first.run_id, "run.json"), "utf8"),
    ) as {
      current_node_id?: string;
      nodes: Record<
        string,
        {
          status: string;
          question?: string;
          error?: string;
        }
      >;
    };
    expect(failedState.nodes.verify?.status).toBe("failed");
    expect(failedState.nodes.verify?.error).toBe("Requirement REQ-001 does not match");
    expect(failedState.current_node_id).toBeUndefined();

    const resumed = await proceed(root, first.run_id);
    expect(resumed.action).toBe(EngineAction.REPORT_FAILURE);
    if (resumed.action !== EngineAction.REPORT_FAILURE) throw new Error("Expected terminal failure");
    expect(resumed.node_id).toBe("verify");
    expect(resumed.outputs["verify.verification"]).toBeDefined();

    const resumedState = JSON.parse(
      await readFile(path.join(root, ".workflow", "runs", first.run_id, "run.json"), "utf8"),
    ) as {
      status: string;
      nodes: Record<string, { status: string; outputs: unknown }>;
    };
    expect(resumedState.status).toBe("failed");
    expect(resumedState.nodes.verify?.status).toBe("failed");
    expect(resumedState.nodes.verify?.outputs).toHaveProperty("verification");
    expect(resumedState.nodes.build?.status).toBe("completed");
  });

  for (const status of ["running", "waiting", "completed", "failed"] as const) {
    it(`allows retrying a ${status} node`, async () => {
      const root = await createFixture();
      const first = await start(root);
      if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the requirements node");

      if (status === "waiting") {
        await act(root, first.run_id, "requirements", requirementsFiles(), {
          status: "waiting",
          question: "需求是否已经差不多？",
        });
      } else if (status === "completed") {
        await act(root, first.run_id, "requirements", requirementsFiles(), {
          status: "completed",
        });
      } else if (status === "failed") {
        await act(root, first.run_id, "requirements", requirementsFiles(), {
          status: "failed",
          error: "Cannot continue",
        });
      }

      const retry = await retryNode(root, first.run_id, "requirements");
      expect(retry.action).toBe(EngineAction.EXECUTE_NODE);
      if (retry.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the retry node");
      expect(retry.node_id).toBe("requirements");

      const runState = JSON.parse(
        await readFile(
          path.join(root, ".workflow", "runs", first.run_id, "run.json"),
          "utf8",
        ),
      ) as {
        status: string;
        current_node_id?: string;
        nodes: Record<
          string,
          {
            status: string;
            attempt: number;
            outputs: Record<string, unknown>;
            question?: string;
            error?: string;
            finished_at?: string;
          }
        >;
      };
      expect(runState.status).toBe("running");
      expect(runState.current_node_id).toBe("requirements");
      expect(runState.nodes.requirements).toMatchObject({
        status: "running",
        attempt: 2,
        outputs: {},
      });
      expect(runState.nodes.requirements?.question).toBeUndefined();
      expect(runState.nodes.requirements?.error).toBeUndefined();
      expect(runState.nodes.requirements?.finished_at).toBeUndefined();
      expect(runState.nodes.solution?.status).toBe("pending");

      expect(
        existsSync(
          path.join(
            root,
            ".workflow",
            "runs",
            first.run_id,
            "nodes",
            "requirements",
            "output",
            "requirements.md",
          ),
        ),
      ).toBe(false);
    });
  }

  it("clears a node and every transitive downstream artifact when retrying", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the requirements node");
    const initial = await completeWorkflow(root, first.run_id);
    expect(initial.action).toBe(EngineAction.REPORT_SUCCESS);

    const runDir = path.join(root, ".workflow", "runs", first.run_id);
    const nodePath = (...segments: string[]) =>
      path.join(runDir, "nodes", ...segments);
    expect(existsSync(nodePath("requirements", "output", "requirements.md"))).toBe(true);
    expect(existsSync(nodePath("solution", "output", "solution.md"))).toBe(true);
    expect(existsSync(nodePath("build", "output", "build-report.md"))).toBe(true);
    expect(existsSync(nodePath("verify", "output", "verification.md"))).toBe(true);

    const retry = await retryNode(root, first.run_id, "solution");
    expect(retry.action).toBe(EngineAction.EXECUTE_NODE);
    if (retry.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the solution node");
    expect(retry.node_id).toBe("solution");

    const runState = JSON.parse(
      await readFile(path.join(runDir, "run.json"), "utf8"),
    ) as {
      status: string;
      current_node_id?: string;
      nodes: Record<
        string,
        {
          status: string;
          attempt: number;
          outputs: Record<string, unknown>;
          finished_at?: string;
        }
      >;
    };
    expect(runState.status).toBe("running");
    expect(runState.current_node_id).toBe("solution");
    expect(runState.nodes.requirements).toMatchObject({
      status: "completed",
    });
    expect(runState.nodes.requirements?.outputs).toHaveProperty("requirements");
    expect(runState.nodes.solution).toMatchObject({
      status: "running",
      attempt: 2,
      outputs: {},
    });
    expect(runState.nodes.solution?.finished_at).toBeUndefined();
    expect(runState.nodes.build).toMatchObject({
      status: "pending",
      attempt: 1,
      outputs: {},
    });
    expect(runState.nodes.build?.finished_at).toBeUndefined();
    expect(runState.nodes.verify).toMatchObject({
      status: "pending",
      attempt: 1,
      outputs: {},
    });
    expect(runState.nodes.verify?.finished_at).toBeUndefined();

    expect(existsSync(nodePath("requirements", "output", "requirements.md"))).toBe(true);
    expect(existsSync(nodePath("solution", "context.yaml"))).toBe(true);
    expect(existsSync(nodePath("solution", "output", "solution.md"))).toBe(false);
    expect(existsSync(nodePath("build", "context.yaml"))).toBe(false);
    expect(existsSync(nodePath("build", "output", "build-report.md"))).toBe(false);
    expect(existsSync(nodePath("verify", "context.yaml"))).toBe(false);
    expect(existsSync(nodePath("verify", "output", "verification.md"))).toBe(false);

    const buildReady = await act(root, first.run_id, "solution", solutionFiles(), {
      status: "completed",
    });
    expect(buildReady.action).toBe(EngineAction.EXECUTE_NODE);
    if (buildReady.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the build node");
    expect(buildReady.node_id).toBe("build");

    const verifyReady = await act(root, first.run_id, "build", buildFiles(), {
      status: "completed",
    });
    expect(verifyReady.action).toBe(EngineAction.EXECUTE_NODE);
    if (verifyReady.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the verify node");
    expect(verifyReady.node_id).toBe("verify");

    const final = await act(root, first.run_id, "verify", verifyFiles(), {
      status: "completed",
    });
    expect(final.action).toBe(EngineAction.REPORT_SUCCESS);
  });

  it("rejects retrying unknown nodes or nodes whose dependencies are incomplete", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the requirements node");

    await expect(retryNode(root, first.run_id, "missing")).rejects.toThrow(
      "Unknown node: missing",
    );
    await expect(retryNode(root, first.run_id, "solution")).rejects.toThrow(
      'dependencies are not completed: requirements',
    );
  });

  it("exposes retry through the CLI", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the requirements node");

    let stdout = "";
    const stdoutSpy = vi
      .spyOn(process.stdout, "write")
      .mockImplementation((chunk) => {
        stdout += String(chunk);
        return true;
      });

    try {
      const exitCode = await main(
        ["retry", first.run_id, "--node", "requirements"],
        {
          workspaceRoot: root,
          skillRoot: workflowSkillRoot(root),
        },
      );
      expect(exitCode).toBe(0);

      const retry = JSON.parse(stdout) as { action: string; node_id: string };
      expect(retry.action).toBe(EngineAction.EXECUTE_NODE);
      expect(retry.node_id).toBe("requirements");
    } finally {
      stdoutSpy.mockRestore();
    }
  });

  it("rejects unknown report status values", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the requirements node");

    await expect(
      advance(root, first.run_id, { status: "success" }),
    ).rejects.toThrow("Invalid report status");
  });

  it("validates the report carried by advance", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the requirements node");

    await expect(
      advance(root, first.run_id, { status: "waiting" }),
    ).rejects.toThrow("without a question");
    await expect(
      advance(root, first.run_id, { status: "failed" }),
    ).rejects.toThrow("without an error");
  });

  it("parses each report status by its own required field and ignores the rest", () => {
    expect(parseNodeReport({ status: "completed", question: "q", error: "e" })).toEqual({
      status: "completed",
    });
    expect(parseNodeReport({ status: "completed", branch: "  fast  " })).toEqual({
      status: "completed",
      branch: "fast",
    });
    expect(parseNodeReport({ status: "completed", branch: "  " })).toEqual({ status: "completed" });
    expect(parseNodeReport({ status: "waiting", question: " why? ", branch: "x", error: "e" })).toEqual({
      status: "waiting",
      question: "why?",
    });
    expect(parseNodeReport({ status: "failed", error: " boom ", branch: "x", question: "q" })).toEqual({
      status: "failed",
      error: "boom",
    });
    expect(() => parseNodeReport({ status: "waiting", question: "  " })).toThrow("without a question");
    expect(() => parseNodeReport({ status: "failed", error: "  " })).toThrow("without an error");
    expect(() => parseNodeReport({})).toThrow('Invalid report status ""');
  });

  it("fails the run instead of throwing when a node input cannot be resolved", async () => {
    const root = await createFixture();
    await writeFile(
      workflowFilePath(root, "probe"),
      `id: probe
params:
  project_dir:
    default: ./app
nodes:
  - id: first
    skill: webapp-requirements
    inputs:
      broken: \${params.project_dir.missing}
    outputs:
      report:
        path: report.md
        type: file
`,
      "utf8",
    );

    const result = await startRun(envFor(root), { workflow: "probe" });
    expect(result.action).toBe(EngineAction.REPORT_FAILURE);
    if (result.action !== EngineAction.REPORT_FAILURE) throw new Error("Expected dispatch failure");
    expect(result.node_id).toBe("first");
    expect(result.error).toContain("Unknown workflow input expression");

    const state = await readRunState(root, result.run_id);
    expect(state.status).toBe("failed");
    expect(state.nodes.first?.status).toBe("failed");
    expect(state.revision).toBe(0);
  });

  it("requires every declared output when a node completes", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the requirements node");

    const result = await advance(
      root,
      first.run_id,
      {
        status: "completed",
      },
      "requirements",
      await readRevision(root, first.run_id),
    );

    expect(result.action).toBe(EngineAction.REPORT_FAILURE);
    if (result.action !== EngineAction.REPORT_FAILURE) throw new Error("Expected workflow failure");
    expect(result.error).toContain('Node is missing output "');
  });

  it("rejects an empty file output", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the requirements node");

    const result = await act(
      root,
      first.run_id,
      "requirements",
      {
        ...requirementsFiles(),
        "requirements.md": "",
      },
      {
        status: "completed",
      },
    );

    expect(result.action).toBe(EngineAction.REPORT_FAILURE);
    if (result.action !== EngineAction.REPORT_FAILURE) throw new Error("Expected workflow failure");
    expect(result.error).toContain("must be a non-empty file");
  });

  it("rejects a directory output without a non-empty file", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the requirements node");

    const result = await act(
      root,
      first.run_id,
      "requirements",
      {
        ...requirementsFiles(),
        "fragments/REQ-001.md": "",
      },
      {
        status: "completed",
      },
    );

    expect(result.action).toBe(EngineAction.REPORT_FAILURE);
    if (result.action !== EngineAction.REPORT_FAILURE) throw new Error("Expected workflow failure");
    expect(result.error).toContain("must contain at least one non-empty file");
  });

  it("returns the terminal result again for a finished run", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the requirements node");

    for (const [nodeId, files] of [
      ["requirements", requirementsFiles()],
      ["solution", solutionFiles()],
      ["build", buildFiles()],
      ["verify", verifyFiles()],
    ] as const) {
      await act(root, first.run_id, nodeId, files, {
        status: "completed",
      });
    }

    const again = await advance(root, first.run_id);
    expect(again.action).toBe(EngineAction.REPORT_SUCCESS);

    const resumed = await proceed(root, first.run_id);
    expect(resumed.action).toBe(EngineAction.REPORT_SUCCESS);
  });

  it("replays a waiting report without restarting the node", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the requirements node");

    await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "waiting",
      question: "需求是否已经差不多？",
    });

    const resumed = await proceed(root, first.run_id);
    expect(resumed.action).toBe(EngineAction.REQUEST_INPUT);
    if (resumed.action !== EngineAction.REQUEST_INPUT) throw new Error("Expected replayed input request");
    expect(resumed.node_id).toBe("requirements");
    expect(resumed.skill).toBe("webapp-requirements");
    expect(resumed).not.toHaveProperty("summary");
    expect(resumed.question).toBe("需求是否已经差不多？");
    expect(resumed.revision).toBe(2);
    expect(resumed.context_path).toContain(
      path.join("nodes", "requirements", "context.yaml"),
    );
    expect(resumed.output_directory).toContain(
      path.join("nodes", "requirements", "output"),
    );

    const resumedState = JSON.parse(
      await readFile(path.join(root, ".workflow", "runs", first.run_id, "run.json"), "utf8"),
    ) as {
      status: string;
      current_node_id?: string;
      nodes: Record<string, { status: string; outputs: Record<string, unknown> }>;
    };
    expect(resumedState.status).toBe("waiting");
    expect(resumedState.current_node_id).toBe("requirements");
    expect(resumedState.nodes.requirements?.status).toBe("waiting");
    expect(resumedState.nodes.requirements?.outputs).toHaveProperty("requirements");

    const outputDir = path.join(
      root,
      ".workflow",
      "runs",
      first.run_id,
      "nodes",
      "requirements",
      "output",
    );
    expect(existsSync(path.join(outputDir, "requirements.md"))).toBe(true);
    expect(existsSync(path.join(outputDir, "fragments"))).toBe(true);

    const again = await proceed(root, first.run_id);
    expect(again.action).toBe(EngineAction.REQUEST_INPUT);

    const next = await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "completed",
    });
    expect(next.action).toBe(EngineAction.EXECUTE_NODE);
    if (next.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the solution node");
    expect(next.node_id).toBe("solution");
    expect(next.revision).toBe(3);
  });

  it("replays the waiting report recorded in run.json", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the requirements node");

    const paused = await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "waiting",
      question: "需求是否已经差不多？",
    });
    expect(paused.action).toBe(EngineAction.REQUEST_INPUT);
    if (paused.action !== EngineAction.REQUEST_INPUT) throw new Error("Expected input request");
    expect(paused).not.toHaveProperty("outputs");

    const outputDir = path.join(
      root,
      ".workflow",
      "runs",
      first.run_id,
      "nodes",
      "requirements",
      "output",
    );
    await writeFile(path.join(outputDir, "requirements.md"), "# Requirements v2\n", "utf8");
    await rm(path.join(outputDir, "fragments"), { recursive: true, force: true });

    const resumed = await proceed(root, first.run_id);
    expect(resumed.action).toBe(EngineAction.REQUEST_INPUT);
    if (resumed.action !== EngineAction.REQUEST_INPUT) throw new Error("Expected replayed input request");
    expect(resumed).not.toHaveProperty("outputs");

    const pausedState = JSON.parse(
      await readFile(path.join(root, ".workflow", "runs", first.run_id, "run.json"), "utf8"),
    ) as { nodes: Record<string, { outputs: Record<string, unknown> }> };
    expect(pausedState.nodes.requirements?.outputs).toHaveProperty("fragments");
  });

  it("resumes from a completed node whose successor was not handed off", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the requirements node");

    const solutionReady = await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "completed",
    });
    if (solutionReady.action !== EngineAction.EXECUTE_NODE) {
      throw new Error("Expected the solution node");
    }

    // 模拟「requirements 已落盘、solution 尚未交接」时进程中断。
    const runPath = path.join(root, ".workflow", "runs", first.run_id, "run.json");
    const state = JSON.parse(await readFile(runPath, "utf8")) as {
      current_node_id?: string;
      nodes: Record<string, unknown>;
    };
    state.current_node_id = "requirements";
    state.nodes.solution = { status: "pending", attempt: 0, outputs: {} };
    await writeFile(runPath, `${JSON.stringify(state, null, 2)}\n`, "utf8");

    const resumed = await proceed(root, first.run_id);
    expect(resumed.action).toBe(EngineAction.EXECUTE_NODE);
    if (resumed.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the solution node");
    expect(resumed.node_id).toBe("solution");
    expect((await readRunState(root, first.run_id)).nodes.solution?.attempt).toBe(1);
  });

  it("settles a run whose final node completed but was not handed off", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the requirements node");

    for (const [nodeId, files] of [
      ["requirements", requirementsFiles()],
      ["solution", solutionFiles()],
      ["build", buildFiles()],
    ] as const) {
      await act(root, first.run_id, nodeId, files, { status: "completed" });
    }

    // 模拟「verify 已落盘、run 尚未收尾」时进程中断。
    const outputDir = path.join(
      root,
      ".workflow",
      "runs",
      first.run_id,
      "nodes",
      "verify",
      "output",
    );
    await mkdir(outputDir, { recursive: true });
    const verificationPath = path.join(outputDir, "verification.md");
    await writeFile(verificationPath, "# Verification\n", "utf8");

    const runPath = path.join(root, ".workflow", "runs", first.run_id, "run.json");
    const state = JSON.parse(await readFile(runPath, "utf8")) as {
      status: string;
      current_node_id?: string;
      nodes: Record<string, unknown>;
    };
    state.status = "running";
    state.current_node_id = "verify";
    state.nodes.verify = {
      status: "completed",
      attempt: 1,
      outputs: { verification: { path: verificationPath, type: "file" } },
    };
    await writeFile(runPath, `${JSON.stringify(state, null, 2)}\n`, "utf8");

    const resumed = await proceed(root, first.run_id);
    expect(resumed.action).toBe(EngineAction.REPORT_SUCCESS);
    expect((await readRunState(root, first.run_id)).status).toBe("completed");
  });

  it("rejects a run whose waiting node is not in the workflow", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the requirements node");

    await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "waiting",
      question: "需求是否已经差不多？",
    });

    const runPath = path.join(root, ".workflow", "runs", first.run_id, "run.json");
    const state = JSON.parse(await readFile(runPath, "utf8")) as {
      current_node_id?: string;
    };
    state.current_node_id = "missing";
    await writeFile(runPath, `${JSON.stringify(state, null, 2)}\n`, "utf8");

    await expect(proceed(root, first.run_id)).rejects.toThrow("Run state has no node");
  });

  it("rejects advance reports that do not match the current node or revision", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the requirements node");
    expect(first.revision).toBe(1);

    await expect(
      advance(root, first.run_id, { status: "completed" }, "solution", 1),
    ).rejects.toThrow("Stale report");

    await expect(
      advance(root, first.run_id, { status: "completed" }, "requirements", 99),
    ).rejects.toThrow("Stale report");

    await expect(
      advance(root, first.run_id, { status: "completed" }),
    ).rejects.toThrow("Missing --node");

    const next = await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "completed",
    });
    expect(next.action).toBe(EngineAction.EXECUTE_NODE);
  });

  it("rejects an answer from an older waiting round of the same node", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the requirements node");

    await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "waiting",
      question: "第一轮问题",
    });

    const resumed = await proceed(root, first.run_id);
    expect(resumed.action).toBe(EngineAction.REQUEST_INPUT);
    if (resumed.action !== EngineAction.REQUEST_INPUT) throw new Error("Expected replayed input request");
    expect(resumed.revision).toBe(2);

    const secondPause = await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "waiting",
      question: "第二轮问题",
    });
    expect(secondPause.action).toBe(EngineAction.REQUEST_INPUT);
    if (secondPause.action !== EngineAction.REQUEST_INPUT) throw new Error("Expected second pause");
    expect(secondPause.revision).toBe(3);

    await expect(
      advance(
        root,
        first.run_id,
        { status: "completed" },
        "requirements",
        resumed.revision,
      ),
    ).rejects.toThrow("Stale report");

    const latest = await proceed(root, first.run_id);
    expect(latest.action).toBe(EngineAction.REQUEST_INPUT);
    if (latest.action !== EngineAction.REQUEST_INPUT) throw new Error("Expected latest input request");
    expect(latest.revision).toBe(3);
    expect(latest.question).toBe("第二轮问题");
  });

  it("resumes a waiting node from a new result without marking it finished", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the requirements node");

    const paused = await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "waiting",
      question: "需求是否已经差不多？",
    });
    expect(paused.action).toBe(EngineAction.REQUEST_INPUT);

    const pausedState = JSON.parse(
      await readFile(
        path.join(root, ".workflow", "runs", first.run_id, "run.json"),
        "utf8",
      ),
    ) as {
      current_node_id?: string;
      nodes: Record<string, { status: string; question?: string }>;
    };
    expect(pausedState.nodes.requirements?.status).toBe("waiting");
    expect(pausedState.nodes.requirements?.question).toBe("需求是否已经差不多？");
    expect(pausedState.current_node_id).toBe("requirements");

    const next = await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "completed",
    });
    expect(next.action).toBe(EngineAction.EXECUTE_NODE);
    if (next.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the solution node");
    expect(next.node_id).toBe("solution");
  });

  it("resolves upstream artifacts to their real paths", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the requirements node");

    const next = await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "completed",
    });
    expect(next.action).toBe(EngineAction.EXECUTE_NODE);
    if (next.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the solution node");

    const requirementsPath = path.join(
      root,
      ".workflow",
      "runs",
      first.run_id,
      "nodes",
      "requirements",
      "output",
      "requirements.md",
    );
    expect(existsSync(requirementsPath)).toBe(true);
    expect(await readFile(next.context_path, "utf8")).toContain(requirementsPath);
  });

  it("ignores workflow changes that only affect comments and formatting", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the requirements node");

    const workflowPath = workflowFilePath(root, "test");
    await writeFile(
      workflowPath,
      `${await readFile(workflowPath, "utf8")}\n# changed\n`,
      "utf8",
    );

    const resumed = await proceed(root, first.run_id);
    expect(resumed.action).toBe(EngineAction.EXECUTE_NODE);
    if (resumed.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the requirements node");
    expect(resumed.node_id).toBe("requirements");
  });

  it("refuses to resume a run after its workflow configuration changed", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the requirements node");

    const workflowPath = workflowFilePath(root, "test");
    await writeFile(
      workflowPath,
      (await readFile(workflowPath, "utf8")).replace(
        "default: ./app",
        "default: ./changed",
      ),
      "utf8",
    );

    await expect(advance(root, first.run_id)).rejects.toThrow("has changed since run");
  });

  it("rejects unknown workflow and node fields", async () => {
    const root = await createFixture();
    await writeFile(
      workflowFilePath(root, "unknown-workflow"),
      [
        "id: unknown-workflow",
        "unexpected: true",
        "nodes:",
        "  - id: requirements",
        "    skill: webapp-requirements",
        "    outputs: {}",
        "",
      ].join("\n"),
      "utf8",
    );
    await writeFile(
      workflowFilePath(root, "unknown-node"),
      [
        "id: unknown-node",
        "nodes:",
        "  - id: requirements",
        "    skill: webapp-requirements",
        "    input: {}",
        "    outputs: {}",
        "",
      ].join("\n"),
      "utf8",
    );

    await expect(
      startRun(envFor(root), { workflow: "unknown-workflow" }),
    ).rejects.toThrow(/Unrecognized key.*unexpected/s);
    await expect(
      startRun(envFor(root), { workflow: "unknown-node" }),
    ).rejects.toThrow(/Unrecognized key.*input/s);
  });

  it("rejects run ids that would escape the runs directory", async () => {
    const root = await createFixture();
    await expect(proceed(root, "../outside")).rejects.toThrow("Invalid run id");
  });

  it("lists workflows without validating every node skill", async () => {
    const root = await createFixture();
    await writeFile(
      workflowFilePath(root, "broken"),
      [
        "id: broken",
        "description: Broken workflow",
        "nodes:",
        "  - id: only",
        "    skill: missing-skill",
        "    outputs: {}",
        "",
      ].join("\n"),
      "utf8",
    );

    const listed = await chooseWorkflow(envFor(root));
    if (listed.action !== EngineAction.CHOOSE_WORKFLOW) throw new Error("Expected a workflow list");
    expect(listed.workflows.map((workflow) => workflow.id)).toEqual(["broken", "test"]);
    expect(listed.workflows.find((workflow) => workflow.id === "test")?.params).toEqual({
      project_dir: {
        default: "./app",
        description: "WebApp project directory",
      },
    });
    expect(listed.workflows.find((workflow) => workflow.id === "broken")?.params).toEqual({});
  });

  it("stores run state under the data directory, separate from workspace and resources", async () => {
    const resourceRoot = await createFixture();
    const workspaceRoot = await mkdtemp(path.join(os.tmpdir(), "workflow-workspace-"));
    temporaryRoots.push(workspaceRoot);
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "workflow-data-"));
    temporaryRoots.push(dataDir);
    process.env.KORA_WF_DATA_DIR = dataDir;
    const skillRoot = workflowSkillRoot(resourceRoot);

    const listed = await chooseWorkflow({ skillRoot });
    if (listed.action !== EngineAction.CHOOSE_WORKFLOW) {
      throw new Error("Expected a workflow list");
    }
    expect(listed.workflows.map((workflow) => workflow.id)).toEqual(["test"]);

    const first = await startRun({ workspaceRoot, skillRoot }, { workflow: "test" });
    expect(first.action).toBe(EngineAction.EXECUTE_NODE);
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the first node to execute");

    // run 产物落在用户级数据目录，而非工作区或资源目录。
    expect(first.output_directory).toContain(
      path.join(dataDir, "runs", first.run_id),
    );
    const context = await readFile(first.context_path, "utf8");
    expect(context).toContain("workspace_root:");
    expect(context).not.toContain("project_root:");
    expect(
      await readFile(
        path.join(dataDir, "runs", first.run_id, "run.json"),
        "utf8",
      ),
    ).toContain('"workflow_id": "test"');
    expect(existsSync(path.join(workspaceRoot, ".workflow"))).toBe(false);
    expect(existsSync(path.join(resourceRoot, ".workflow"))).toBe(false);
  });

});

async function act(
  root: string,
  runId: string,
  nodeId: string,
  files: Record<string, string>,
  outcome: ReportInput,
) {
  const outputDir = path.join(root, ".workflow", "runs", runId, "nodes", nodeId, "output");
  await mkdir(outputDir, { recursive: true });

  for (const [relativePath, content] of Object.entries(files)) {
    const absolutePath = path.join(outputDir, relativePath);
    await mkdir(path.dirname(absolutePath), { recursive: true });
    await writeFile(absolutePath, content, "utf8");
  }

  return advance(root, runId, outcome, nodeId, await readRevision(root, runId));
}

function envFor(root: string): EngineEnv {
  return { workspaceRoot: root, skillRoot: workflowSkillRoot(root) };
}

function start(root: string) {
  return startRun(envFor(root), { workflow: "test" });
}

function proceed(root: string, runId: string) {
  return continueRun(envFor(root), { runId });
}

function retryNode(root: string, runId: string, node: string) {
  return retryRun(envFor(root), { runId, node });
}

/** 与 CLI 一致：原始上报字段先经 parseNodeReport 解析，再交给引擎。 */
async function advance(
  root: string,
  runId: string,
  outcome: ReportInput = { status: "completed" },
  node?: string,
  revision?: number,
) {
  return advanceRun(envFor(root), {
    runId,
    ...(node !== undefined ? { node } : {}),
    ...(revision !== undefined ? { revision } : {}),
    report: parseNodeReport(outcome),
  });
}

async function readRevision(root: string, runId: string): Promise<number> {
  const state = JSON.parse(
    await readFile(path.join(root, ".workflow", "runs", runId, "run.json"), "utf8"),
  ) as { revision: number };
  return state.revision;
}

async function readRunState(root: string, runId: string): Promise<RunState> {
  return JSON.parse(
    await readFile(path.join(root, ".workflow", "runs", runId, "run.json"), "utf8"),
  ) as RunState;
}

function requirementsFiles(): Record<string, string> {
  return {
    "requirements.md": "# Requirements\n",
    "fragments/REQ-001.md": "# REQ-001\n",
    "open-questions.md": "无\n",
  };
}

function solutionFiles(): Record<string, string> {
  return { "solution.md": "# Solution\n" };
}

function buildFiles(): Record<string, string> {
  return { "build-report.md": "# Build\n" };
}

function verifyFiles(): Record<string, string> {
  return { "verification.md": "# Verification\n" };
}

async function completeWorkflow(root: string, runId: string) {
  for (const [nodeId, files] of [
    ["requirements", requirementsFiles()],
    ["solution", solutionFiles()],
    ["build", buildFiles()],
    ["verify", verifyFiles()],
  ] as const) {
    const result = await act(root, runId, nodeId, files, {
      status: "completed",
    });
    if (nodeId === "verify") return result;
  }
  throw new Error("Workflow fixture has no verification node");
}

async function createFixture(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "workflow-engine-"));
  temporaryRoots.push(root);
  await mkdir(path.join(root, ".agents", "skills", "kora-wf", "workflows"), {
    recursive: true,
  });

  for (const skill of [
    "webapp-requirements",
    "webapp-solution-review",
    "webapp-build",
    "webapp-verify",
  ]) {
    const skillDir = path.join(root, ".agents", "skills", skill);
    await mkdir(skillDir, { recursive: true });
    await writeFile(
      path.join(skillDir, "SKILL.md"),
      `---\nname: ${skill}\ndescription: Fixture skill.\n---\n`,
      "utf8",
    );
  }

  await writeFile(
    workflowFilePath(root, "test"),
    `id: test
params:
  project_dir:
    default: ./app
    description: WebApp project directory
nodes:
  - id: requirements
    skill: webapp-requirements
    next: solution
    inputs:
      project_dir: \${params.project_dir}
    outputs:
      requirements:
        path: requirements.md
        type: file
      fragments:
        path: fragments
        type: directory
      open_questions:
        path: open-questions.md
        type: file
  - id: solution
    skill: webapp-solution-review
    next: build
    inputs:
      requirements: \${nodes.requirements.outputs.requirements}
    outputs:
      solution:
        path: solution.md
        type: file
  - id: build
    skill: webapp-build
    next: verify
    inputs:
      solution: \${nodes.solution.outputs.solution}
    outputs:
      build_report:
        path: build-report.md
        type: file
  - id: verify
    skill: webapp-verify
    inputs:
      build_report: \${nodes.build.outputs.build_report}
    outputs:
      verification:
        path: verification.md
        type: file
`,
    "utf8",
  );

  // run 状态与产物统一存放在用户级数据目录；测试里指向该临时 root 下的 .workflow 以保持隔离。
  process.env.KORA_WF_DATA_DIR = path.join(root, ".workflow");

  return root;
}

function startBranchWorkflow(root: string) {
  return startRun(envFor(root), { workflow: "branch" });
}

function startNestedBranchWorkflow(root: string) {
  return startRun(envFor(root), { workflow: "nested" });
}

async function createBranchFixture(): Promise<string> {
  const root = await createFixture();
  await writeFile(
    workflowFilePath(root, "branch"),
    `id: branch
nodes:
  - id: start
    skill: webapp-requirements
    next: decide
    outputs:
      seed:
        path: seed.md
        type: file
  - id: decide
    skill: webapp-solution-review
    branch:
      approved: left
      revise: right
    outputs: {}
  - id: left
    skill: webapp-build
    next: left_leaf
    outputs: {}
  - id: left_leaf
    skill: webapp-verify
    next: merge
    outputs:
      report:
        path: report.md
        type: file
  - id: right
    skill: webapp-build
    next: right_leaf
    outputs: {}
  - id: right_leaf
    skill: webapp-verify
    next: merge
    outputs:
      report:
        path: report.md
        type: file
  - id: merge
    skill: webapp-verify
    next: final
    inputs:
      seed: \${nodes.start.outputs.seed}
    outputs: {}
  - id: final
    skill: webapp-requirements
    outputs: {}
`,
    "utf8",
  );
  return root;
}

async function createNestedBranchFixture(): Promise<string> {
  const root = await createFixture();
  await writeFile(
    workflowFilePath(root, "nested"),
    `id: nested
nodes:
  - id: start
    skill: webapp-requirements
    next: outer
    outputs: {}
  - id: outer
    skill: webapp-solution-review
    branch:
      approved: inner
      revise: right
    outputs: {}
  - id: inner
    skill: webapp-solution-review
    branch:
      fast: fast
      full: full
    outputs: {}
  - id: fast
    skill: webapp-build
    next: fast_leaf
    outputs: {}
  - id: fast_leaf
    skill: webapp-verify
    next: merge
    outputs:
      report:
        path: report.md
        type: file
  - id: full
    skill: webapp-build
    next: full_leaf
    outputs: {}
  - id: full_leaf
    skill: webapp-verify
    next: merge
    outputs:
      report:
        path: report.md
        type: file
  - id: right
    skill: webapp-build
    outputs: {}
  - id: merge
    skill: webapp-verify
    outputs: {}
`,
    "utf8",
  );
  return root;
}
