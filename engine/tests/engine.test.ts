import { existsSync } from "node:fs";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { advanceRun, chooseWorkflow, continueRun, startRun } from "../src/engine.js";
import { loadWorkflow, parseWorkflowParams } from "../src/workflow.js";

const temporaryRoots: string[] = [];

const workflowFilePath = (root: string, name: string): string =>
  path.join(root, ".agents", "skills", "kora-wf", "workflows", `${name}.yaml`);

const workflowSkillRoot = (root: string): string =>
  path.join(root, ".agents", "skills", "kora-wf");

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true })));
});

interface NodeOutcome {
  status: "needs_input" | "succeeded" | "failed";
  summary: string;
  questions?: string[];
}

describe("workflow engine", () => {
  it("pauses for both confirmations, resumes, then builds and verifies", async () => {
    const root = await createFixture();

    const first = await start(root, ["target=./app"]);
    expect(first.status).toBe("ready");
    if (first.status !== "ready") throw new Error("Expected the first node to be ready");
    expect(first.node_id).toBe("requirements");
    expect(first.output_directory).toContain(
      path.join(".workflow", "runs", first.run_id, "nodes", "requirements", "output"),
    );

    const context = await readFile(first.context_path, "utf8");
    expect(context).toContain("result_file:");

    await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "needs_input",
      summary: "Need confirmation",
      questions: ["需求是否已经差不多？"],
    });
    const paused = await advance(root, first.run_id);
    expect(paused.status).toBe("needs_input");
    if (paused.status !== "needs_input") throw new Error("Expected input request");
    expect(paused.node_id).toBe("requirements");
    expect(paused.questions).toEqual(["需求是否已经差不多？"]);

    const resumed = await proceed(root, first.run_id);
    expect(resumed.status).toBe("ready");
    if (resumed.status !== "ready") throw new Error("Expected continue");
    expect(resumed.node_id).toBe("requirements");

    await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "succeeded",
      summary: "Requirements confirmed",
    });
    const solutionReady = await advance(root, first.run_id);
    expect(solutionReady.status).toBe("ready");
    if (solutionReady.status !== "ready") throw new Error("Expected the solution node");
    expect(solutionReady.node_id).toBe("solution");

    await act(root, first.run_id, "solution", solutionFiles(), {
      status: "needs_input",
      summary: "Need approval",
      questions: ["是否确认方案通过？"],
    });
    const approval = await advance(root, first.run_id);
    expect(approval.status).toBe("needs_input");

    const resumedSolution = await proceed(root, first.run_id);
    expect(resumedSolution.status).toBe("ready");
    await act(root, first.run_id, "solution", solutionFiles(), {
      status: "succeeded",
      summary: "Solution approved",
    });

    const buildReady = await advance(root, first.run_id);
    expect(buildReady.status).toBe("ready");
    if (buildReady.status !== "ready") throw new Error("Expected the build node");
    expect(buildReady.node_id).toBe("build");
    await act(root, first.run_id, "build", buildFiles(), {
      status: "succeeded",
      summary: "Build completed",
    });

    const verifyReady = await advance(root, first.run_id);
    expect(verifyReady.status).toBe("ready");
    if (verifyReady.status !== "ready") throw new Error("Expected the verify node");
    expect(verifyReady.node_id).toBe("verify");
    await act(root, first.run_id, "verify", verifyFiles(), {
      status: "succeeded",
      summary: "Verification passed",
    });

    const final = await advance(root, first.run_id);
    expect(final.status).toBe("succeeded");
    if (final.status !== "succeeded") throw new Error("Expected workflow success");
    expect(Object.keys(final.outputs)).toEqual([
      "requirements.requirements",
      "requirements.fragments",
      "requirements.open_questions",
      "solution.solution",
      "build.build_report",
      "verify.verification",
    ]);

    const runState = JSON.parse(
      await readFile(
        path.join(root, ".workflow", "runs", first.run_id, "run.json"),
        "utf8",
      ),
    ) as { status: string };
    expect(runState.status).toBe("succeeded");
  });

  it("rejects unknown workflow parameters before starting a run", async () => {
    const root = await createFixture();
    const { workflow } = await loadWorkflow(workflowSkillRoot(root), "test");
    expect(() => parseWorkflowParams(workflow, ["unknown=value"])).toThrow(
      "Unknown parameter: unknown",
    );
  });

  it("rejects duplicate workflow parameters", async () => {
    const root = await createFixture();
    const { workflow } = await loadWorkflow(workflowSkillRoot(root), "test");
    expect(() => parseWorkflowParams(workflow, ["target=./a", "target=./b"])).toThrow(
      "Duplicate parameter: target",
    );
  });

  it("keeps the verification artifact when acceptance fails", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.status !== "ready") throw new Error("Expected the requirements node");

    await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "succeeded",
      summary: "Requirements confirmed",
    });
    await advance(root, first.run_id);

    await act(root, first.run_id, "solution", solutionFiles(), {
      status: "succeeded",
      summary: "Solution approved",
    });
    await advance(root, first.run_id);

    await act(root, first.run_id, "build", buildFiles(), {
      status: "succeeded",
      summary: "Build completed",
    });
    await advance(root, first.run_id);

    await act(root, first.run_id, "verify", verifyFiles(), {
      status: "failed",
      summary: "Requirement REQ-001 does not match",
    });
    const final = await advance(root, first.run_id);

    expect(final.status).toBe("failed");
    if (final.status !== "failed") throw new Error("Expected workflow failure");
    expect(final.outputs["verify.verification"]).toBeDefined();

    const retried = await proceed(root, first.run_id);
    expect(retried.status).toBe("ready");
    if (retried.status !== "ready") throw new Error("Expected verify to rerun");
    expect(retried.node_id).toBe("verify");
    expect(retried.attempt).toBe(2);

    const runState = JSON.parse(
      await readFile(path.join(root, ".workflow", "runs", first.run_id, "run.json"), "utf8"),
    ) as { status: string; nodes: Record<string, { status: string; outputs: unknown }> };
    expect(runState.status).toBe("running");
    expect(runState.nodes.verify?.outputs).toEqual({});
    expect(runState.nodes.build?.status).toBe("succeeded");
  });

  it("reports a clear error when the node has no result.json", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.status !== "ready") throw new Error("Expected the requirements node");

    await expect(advance(root, first.run_id)).rejects.toThrow("has no result file");
  });

  it("returns the terminal result again for a finished run", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.status !== "ready") throw new Error("Expected the requirements node");

    for (const [nodeId, files] of [
      ["requirements", requirementsFiles()],
      ["solution", solutionFiles()],
      ["build", buildFiles()],
      ["verify", verifyFiles()],
    ] as const) {
      await act(root, first.run_id, nodeId, files, {
        status: "succeeded",
        summary: `${nodeId} done`,
      });
      await advance(root, first.run_id);
    }

    const again = await advance(root, first.run_id);
    expect(again.status).toBe("succeeded");

    const resumed = await proceed(root, first.run_id);
    expect(resumed.status).toBe("succeeded");
  });

  it("clears stale outputs before a node reruns", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.status !== "ready") throw new Error("Expected the requirements node");

    await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "needs_input",
      summary: "Need confirmation",
      questions: ["需求是否已经差不多？"],
    });
    await advance(root, first.run_id);

    const resumed = await proceed(root, first.run_id);
    expect(resumed.status).toBe("ready");

    const outputDir = path.join(
      root,
      ".workflow",
      "runs",
      first.run_id,
      "nodes",
      "requirements",
      "output",
    );
    expect(existsSync(path.join(outputDir, "requirements.md"))).toBe(false);
    expect(existsSync(path.join(outputDir, "fragments"))).toBe(false);
  });

  it("resumes a waiting node from a new result without marking it finished", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.status !== "ready") throw new Error("Expected the requirements node");

    await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "needs_input",
      summary: "Need confirmation",
      questions: ["需求是否已经差不多？"],
    });
    const paused = await advance(root, first.run_id);
    expect(paused.status).toBe("needs_input");

    const pausedState = JSON.parse(
      await readFile(
        path.join(root, ".workflow", "runs", first.run_id, "run.json"),
        "utf8",
      ),
    ) as { nodes: Record<string, { finished_at?: string }> };
    expect(pausedState.nodes.requirements?.finished_at).toBeUndefined();

    await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "succeeded",
      summary: "Requirements confirmed",
    });
    const next = await advance(root, first.run_id);
    expect(next.status).toBe("ready");
    if (next.status !== "ready") throw new Error("Expected the solution node");
    expect(next.node_id).toBe("solution");
  });

  it("resolves upstream artifacts to their real paths", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.status !== "ready") throw new Error("Expected the requirements node");

    await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "succeeded",
      summary: "Requirements confirmed",
    });

    const next = await advance(root, first.run_id);
    expect(next.status).toBe("ready");
    if (next.status !== "ready") throw new Error("Expected the solution node");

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

  it("refuses to resume a run after its workflow changed", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.status !== "ready") throw new Error("Expected the requirements node");

    const workflowPath = workflowFilePath(root, "test");
    await writeFile(
      workflowPath,
      `${await readFile(workflowPath, "utf8")}\n# changed\n`,
      "utf8",
    );

    await expect(advance(root, first.run_id)).rejects.toThrow("has changed since run");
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

    const listed = await chooseWorkflow(workflowSkillRoot(root));
    if (listed.status !== "choose_workflow") throw new Error("Expected a workflow list");
    expect(listed.workflows.map((workflow) => workflow.id)).toEqual(["broken", "test"]);
  });

  it("uses user-level resources while keeping run state in the workspace", async () => {
    const resourceRoot = await createFixture();
    const workspaceRoot = await mkdtemp(path.join(os.tmpdir(), "workflow-workspace-"));
    temporaryRoots.push(workspaceRoot);
    const skillRoot = workflowSkillRoot(resourceRoot);

    const listed = await chooseWorkflow(skillRoot);
    if (listed.status !== "choose_workflow") {
      throw new Error("Expected a workflow list");
    }
    expect(listed.workflows.map((workflow) => workflow.id)).toEqual(["test"]);

    const first = await startRun({
      workspaceRoot,
      skillRoot,
      workflowName: "test",
      parameterTokens: [],
    });
    expect(first.status).toBe("ready");
    if (first.status !== "ready") throw new Error("Expected the first node to be ready");

    expect(first.output_directory).toContain(
      path.join(workspaceRoot, ".workflow", "runs", first.run_id),
    );
    const context = await readFile(first.context_path, "utf8");
    expect(context).toContain("workspace_root:");
    expect(context).not.toContain("project_root:");
    expect(
      await readFile(
        path.join(workspaceRoot, ".workflow", "runs", first.run_id, "run.json"),
        "utf8",
      ),
    ).toContain('"workflow_id": "test"');
    expect(existsSync(path.join(resourceRoot, ".workflow"))).toBe(false);
  });

});

async function act(
  root: string,
  runId: string,
  nodeId: string,
  files: Record<string, string>,
  outcome: NodeOutcome,
): Promise<void> {
  const nodeDir = path.join(root, ".workflow", "runs", runId, "nodes", nodeId);
  const outputDir = path.join(nodeDir, "output");
  await mkdir(outputDir, { recursive: true });

  for (const [relativePath, content] of Object.entries(files)) {
    const absolutePath = path.join(outputDir, relativePath);
    await mkdir(path.dirname(absolutePath), { recursive: true });
    await writeFile(absolutePath, content, "utf8");
  }

  await writeFile(
    path.join(nodeDir, "result.json"),
    JSON.stringify({ questions: [], ...outcome }),
    "utf8",
  );
}

function start(root: string, parameterTokens: string[] = []) {
  return startRun({
    workspaceRoot: root,
    skillRoot: workflowSkillRoot(root),
    workflowName: "test",
    parameterTokens,
  });
}

function proceed(root: string, runId: string) {
  return continueRun({
    workspaceRoot: root,
    skillRoot: workflowSkillRoot(root),
    runId,
  });
}

function advance(root: string, runId: string) {
  return advanceRun({
    workspaceRoot: root,
    skillRoot: workflowSkillRoot(root),
    runId,
  });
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
  target:
    type: path
    default: ./app
nodes:
  - id: requirements
    skill: webapp-requirements
    inputs:
      target: \${params.target}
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
    needs: [requirements]
    inputs:
      requirements: \${nodes.requirements.outputs.requirements}
    outputs:
      solution:
        path: solution.md
        type: file
  - id: build
    skill: webapp-build
    needs: [solution]
    inputs:
      solution: \${nodes.solution.outputs.solution}
    outputs:
      build_report:
        path: build-report.md
        type: file
  - id: verify
    skill: webapp-verify
    needs: [build]
    inputs:
      build_report: \${nodes.build.outputs.build_report}
    outputs:
      verification:
        path: verification.md
        type: file
`,
    "utf8",
  );

  return root;
}
