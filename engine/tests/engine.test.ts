import { existsSync } from "node:fs";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { advanceRun, chooseWorkflow, continueRun, startRun } from "../src/engine.js";
import { main } from "../src/main.js";
import {
  artifactStateSchema,
  engineActions,
  nodeReportStatuses,
} from "../src/types.js";

const temporaryRoots: string[] = [];

const workflowFilePath = (root: string, name: string): string =>
  path.join(root, ".agents", "skills", "kora-wf", "workflows", `${name}.yaml`);

const workflowSkillRoot = (root: string): string =>
  path.join(root, ".agents", "skills", "kora-wf");

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true })));
});

interface ReportInput {
  status: string;
  summary: string;
  questions?: string[];
}

describe("workflow engine", () => {
  it("keeps node statuses to one word and engine actions to two words", () => {
    expect(nodeReportStatuses.every((status) => /^[a-z]+$/.test(status))).toBe(true);
    expect(engineActions.every((action) => /^[a-z]+_[a-z]+$/.test(action))).toBe(true);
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
    expect(first.action).toBe("execute_node");
    if (first.action !== "execute_node") throw new Error("Expected the first node to execute");
    expect(first.node_id).toBe("requirements");
    expect(first.output_directory).toContain(
      path.join(".workflow", "runs", first.run_id, "nodes", "requirements", "output"),
    );

    const context = await readFile(first.context_path, "utf8");
    expect(context).toContain("run_id:");
    expect(context).not.toContain("result_file");

    const paused = await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "waiting",
      summary: "Need confirmation",
      questions: ["需求是否已经差不多？"],
    });
    expect(paused.action).toBe("request_input");
    if (paused.action !== "request_input") throw new Error("Expected input request");
    expect(paused.node_id).toBe("requirements");
    expect(paused.questions).toEqual(["需求是否已经差不多？"]);

    const resumed = await proceed(root, first.run_id);
    expect(resumed.action).toBe("request_input");
    if (resumed.action !== "request_input") throw new Error("Expected replayed input request");
    expect(resumed.node_id).toBe("requirements");
    expect(resumed.questions).toEqual(["需求是否已经差不多？"]);

    const solutionReady = await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "completed",
      summary: "Requirements confirmed",
    });
    expect(solutionReady.action).toBe("execute_node");
    if (solutionReady.action !== "execute_node") throw new Error("Expected the solution node");
    expect(solutionReady.node_id).toBe("solution");

    const approval = await act(root, first.run_id, "solution", solutionFiles(), {
      status: "waiting",
      summary: "Need approval",
      questions: ["是否确认方案通过？"],
    });
    expect(approval.action).toBe("request_input");

    const resumedSolution = await proceed(root, first.run_id);
    expect(resumedSolution.action).toBe("request_input");
    if (resumedSolution.action !== "request_input") {
      throw new Error("Expected replayed input request");
    }
    expect(resumedSolution.node_id).toBe("solution");
    expect(resumedSolution.questions).toEqual(["是否确认方案通过？"]);
    const buildReady = await act(root, first.run_id, "solution", solutionFiles(), {
      status: "completed",
      summary: "Solution approved",
    });
    expect(buildReady.action).toBe("execute_node");
    if (buildReady.action !== "execute_node") throw new Error("Expected the build node");
    expect(buildReady.node_id).toBe("build");
    const verifyReady = await act(root, first.run_id, "build", buildFiles(), {
      status: "completed",
      summary: "Build completed",
    });
    expect(verifyReady.action).toBe("execute_node");
    if (verifyReady.action !== "execute_node") throw new Error("Expected the verify node");
    expect(verifyReady.node_id).toBe("verify");
    const final = await act(root, first.run_id, "verify", verifyFiles(), {
      status: "completed",
      summary: "Verification passed",
    });
    expect(final.action).toBe("report_success");
    if (final.action !== "report_success") throw new Error("Expected workflow success");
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

  it("rejects positional parameters when starting a run", async () => {
    const root = await createFixture();
    const stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);

    try {
      const exitCode = await main(["start", "test", "project_dir=./app"], {
        workspaceRoot: root,
        skillRoot: workflowSkillRoot(root),
      });
      expect(exitCode).toBe(1);
      expect(existsSync(path.join(root, ".workflow"))).toBe(false);
    } finally {
      stdout.mockRestore();
      stderr.mockRestore();
    }
  });

  it("uses the parameter values defined by the workflow", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== "execute_node") throw new Error("Expected the requirements node");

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
    const first = await startRun({
      workspaceRoot: root,
      skillRoot: workflowSkillRoot(root),
      workflowName: "test",
      params: { project_dir: "./custom-app" },
    });
    if (first.action !== "execute_node") throw new Error("Expected the requirements node");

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
      expect(first.action).toBe("execute_node");
      expect(await readFile(first.context_path, "utf8")).toContain(
        "project_dir: ./cli-app",
      );
    } finally {
      stdoutSpy.mockRestore();
      stderr.mockRestore();
    }
  });

  it("rejects parameter names not declared by the workflow", async () => {
    const root = await createFixture();
    await expect(
      startRun({
        workspaceRoot: root,
        skillRoot: workflowSkillRoot(root),
        workflowName: "test",
        params: { unknown: "value" },
      }),
    ).rejects.toThrow("Unknown parameter: unknown");
    expect(existsSync(path.join(root, ".workflow"))).toBe(false);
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
      startRun({
        workspaceRoot: root,
        skillRoot: workflowSkillRoot(root),
        workflowName: "required",
      }),
    ).rejects.toThrow("Missing required parameter: project");
    expect(existsSync(path.join(root, ".workflow"))).toBe(false);

    const first = await startRun({
      workspaceRoot: root,
      skillRoot: workflowSkillRoot(root),
      workflowName: "required",
      params: { project: "alpha" },
    });
    if (first.action !== "execute_node") throw new Error("Expected the requirements node");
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
      startRun({
        workspaceRoot: root,
        skillRoot: workflowSkillRoot(root),
        workflowName: "invalid-param",
      }),
    ).rejects.toThrow("Parameter cannot declare both default and required");
  });

  it("keeps only the latest report in current", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== "execute_node") throw new Error("Expected the requirements node");

    await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "waiting",
      summary: "Need first confirmation",
      questions: ["第一轮问题"],
    });

    const secondPause = await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "waiting",
      summary: "Need second confirmation",
      questions: ["第二轮问题"],
    });
    expect(secondPause.action).toBe("request_input");
    if (secondPause.action !== "request_input") {
      throw new Error("Expected second input request");
    }
    expect(secondPause.questions).toEqual(["第二轮问题"]);

    await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "completed",
      summary: "Requirements confirmed",
    });

    const runDir = path.join(root, ".workflow", "runs", first.run_id);
    const runState = JSON.parse(
      await readFile(path.join(runDir, "run.json"), "utf8"),
    ) as {
      current?: { node: string; status: string; summary: string; questions: string[] };
      nodes: Record<
        string,
        {
          status: string;
          outputs: Record<string, unknown>;
        }
      >;
    };
    expect(runState.nodes.requirements).toMatchObject({
      status: "completed",
    });
    expect(runState.nodes.requirements?.outputs).toHaveProperty("requirements");
    expect(runState.current).toEqual({
      node: "solution",
      status: "running",
      summary: "",
      questions: [],
    });
  });

  it("records node attempts, timing, and summaries", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== "execute_node") throw new Error("Expected the requirements node");

    const runPath = path.join(root, ".workflow", "runs", first.run_id, "run.json");
    const initial = JSON.parse(await readFile(runPath, "utf8")) as {
      nodes: Record<
        string,
        {
          attempt: number;
          started_at?: string;
          finished_at?: string;
          summary: string;
        }
      >;
    };
    expect(initial.nodes.requirements?.attempt).toBe(1);
    expect(initial.nodes.requirements?.started_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(initial.nodes.requirements?.finished_at).toBeUndefined();
    expect(initial.nodes.requirements?.summary).toBe("");

    await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "waiting",
      summary: "Need confirmation",
      questions: ["需求是否已经差不多？"],
    });
    const waiting = JSON.parse(await readFile(runPath, "utf8")) as {
      nodes: Record<
        string,
        {
          attempt: number;
          finished_at?: string;
          summary: string;
        }
      >;
    };
    expect(waiting.nodes.requirements?.attempt).toBe(1);
    expect(waiting.nodes.requirements?.finished_at).toBeUndefined();
    expect(waiting.nodes.requirements?.summary).toBe("Need confirmation");

    await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "completed",
      summary: "Requirements confirmed",
    });
    const completed = JSON.parse(await readFile(runPath, "utf8")) as {
      nodes: Record<
        string,
        {
          attempt: number;
          finished_at?: string;
          summary: string;
        }
      >;
    };
    expect(completed.nodes.requirements?.attempt).toBe(1);
    expect(completed.nodes.requirements?.finished_at).toMatch(
      /^\d{4}-\d{2}-\d{2}T/,
    );
    expect(completed.nodes.requirements?.summary).toBe("Requirements confirmed");
  });

  it("starts a new attempt when an unfinished node is reissued", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== "execute_node") throw new Error("Expected the requirements node");

    const resumed = await proceed(root, first.run_id);
    expect(resumed.action).toBe("execute_node");
    if (resumed.action !== "execute_node") throw new Error("Expected a resumed node");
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
    if (first.action !== "execute_node") throw new Error("Expected the requirements node");

    await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "completed",
      summary: "Requirements confirmed",
    });

    await act(root, first.run_id, "solution", solutionFiles(), {
      status: "completed",
      summary: "Solution approved",
    });

    await act(root, first.run_id, "build", buildFiles(), {
      status: "completed",
      summary: "Build completed",
    });

    const final = await act(root, first.run_id, "verify", verifyFiles(), {
      status: "failed",
      summary: "Requirement REQ-001 does not match",
    });

    expect(final.action).toBe("report_failure");
    if (final.action !== "report_failure") throw new Error("Expected workflow failure");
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
      current?: { node: string; status: string; summary: string; questions: string[] };
      nodes: Record<
        string,
        {
          status: string;
          error?: string;
        }
      >;
    };
    expect(failedState.nodes.verify?.status).toBe("failed");
    expect(failedState.nodes.verify?.error).toBe("Requirement REQ-001 does not match");
    expect(failedState.current).toEqual({
      node: "verify",
      status: "failed",
      summary: "Requirement REQ-001 does not match",
      questions: [],
    });

    const resumed = await proceed(root, first.run_id);
    expect(resumed.action).toBe("report_failure");
    if (resumed.action !== "report_failure") throw new Error("Expected terminal failure");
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

  it("rejects unknown report status values", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== "execute_node") throw new Error("Expected the requirements node");

    await expect(
      advance(root, first.run_id, { status: "success", summary: "Legacy result" }),
    ).rejects.toThrow("Invalid report status");
  });

  it("validates the report carried by advance", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== "execute_node") throw new Error("Expected the requirements node");

    await expect(
      advance(root, first.run_id, { status: "waiting", summary: "Need input" }),
    ).rejects.toThrow("without questions");
    await expect(
      advance(root, first.run_id, { status: "failed", summary: "" }),
    ).rejects.toThrow("without a summary");
  });

  it("requires every declared output when a node completes", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== "execute_node") throw new Error("Expected the requirements node");

    const result = await advance(
      root,
      first.run_id,
      {
        status: "completed",
        summary: "Requirements completed",
      },
      "requirements",
      await readRevision(root, first.run_id),
    );

    expect(result.action).toBe("report_failure");
    if (result.action !== "report_failure") throw new Error("Expected workflow failure");
    expect(result.error).toContain('Node is missing output "');
  });

  it("rejects an empty file output", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== "execute_node") throw new Error("Expected the requirements node");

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
        summary: "Requirements completed",
      },
    );

    expect(result.action).toBe("report_failure");
    if (result.action !== "report_failure") throw new Error("Expected workflow failure");
    expect(result.error).toContain("must be a non-empty file");
  });

  it("rejects a directory output without a non-empty file", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== "execute_node") throw new Error("Expected the requirements node");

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
        summary: "Requirements completed",
      },
    );

    expect(result.action).toBe("report_failure");
    if (result.action !== "report_failure") throw new Error("Expected workflow failure");
    expect(result.error).toContain("must contain at least one non-empty file");
  });

  it("returns the terminal result again for a finished run", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== "execute_node") throw new Error("Expected the requirements node");

    for (const [nodeId, files] of [
      ["requirements", requirementsFiles()],
      ["solution", solutionFiles()],
      ["build", buildFiles()],
      ["verify", verifyFiles()],
    ] as const) {
      await act(root, first.run_id, nodeId, files, {
        status: "completed",
        summary: `${nodeId} done`,
      });
    }

    const again = await advance(root, first.run_id);
    expect(again.action).toBe("report_success");

    const resumed = await proceed(root, first.run_id);
    expect(resumed.action).toBe("report_success");
  });

  it("replays a waiting report without restarting the node", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== "execute_node") throw new Error("Expected the requirements node");

    await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "waiting",
      summary: "Need confirmation",
      questions: ["需求是否已经差不多？"],
    });

    const resumed = await proceed(root, first.run_id);
    expect(resumed.action).toBe("request_input");
    if (resumed.action !== "request_input") throw new Error("Expected replayed input request");
    expect(resumed.node_id).toBe("requirements");
    expect(resumed.skill).toBe("webapp-requirements");
    expect(resumed.summary).toBe("Need confirmation");
    expect(resumed.questions).toEqual(["需求是否已经差不多？"]);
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
      current?: { node: string; status: string; summary: string; questions: string[] };
      nodes: Record<string, { status: string; outputs: Record<string, unknown> }>;
    };
    expect(resumedState.status).toBe("waiting");
    expect(resumedState.nodes.requirements?.status).toBe("waiting");
    expect(resumedState.nodes.requirements?.outputs).toHaveProperty("requirements");
    expect(resumedState.current).toEqual({
      node: "requirements",
      status: "waiting",
      summary: "Need confirmation",
      questions: ["需求是否已经差不多？"],
    });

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
    expect(again.action).toBe("request_input");

    const next = await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "completed",
      summary: "Requirements confirmed",
    });
    expect(next.action).toBe("execute_node");
    if (next.action !== "execute_node") throw new Error("Expected the solution node");
    expect(next.node_id).toBe("solution");
    expect(next.revision).toBe(3);
  });

  it("replays the waiting report recorded in run.json", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== "execute_node") throw new Error("Expected the requirements node");

    const paused = await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "waiting",
      summary: "Need confirmation",
      questions: ["需求是否已经差不多？"],
    });
    expect(paused.action).toBe("request_input");
    if (paused.action !== "request_input") throw new Error("Expected input request");
    expect(paused.outputs["requirements.requirements"]).toBeDefined();
    expect(paused.outputs["requirements.fragments"]).toBeDefined();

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
    expect(resumed.action).toBe("request_input");
    if (resumed.action !== "request_input") throw new Error("Expected replayed input request");
    expect(resumed.outputs["requirements.requirements"]).toBeDefined();
    expect(resumed.outputs["requirements.fragments"]).toBeDefined();

    const pausedState = JSON.parse(
      await readFile(path.join(root, ".workflow", "runs", first.run_id, "run.json"), "utf8"),
    ) as { nodes: Record<string, { outputs: Record<string, unknown> }> };
    expect(pausedState.nodes.requirements?.outputs).toHaveProperty("fragments");
  });

  it("rejects a run whose waiting node is not in the workflow", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== "execute_node") throw new Error("Expected the requirements node");

    await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "waiting",
      summary: "Need confirmation",
      questions: ["需求是否已经差不多？"],
    });

    const runPath = path.join(root, ".workflow", "runs", first.run_id, "run.json");
    const state = JSON.parse(await readFile(runPath, "utf8")) as {
      current?: { node: string };
    };
    if (state.current) state.current.node = "missing";
    await writeFile(runPath, `${JSON.stringify(state, null, 2)}\n`, "utf8");

    await expect(proceed(root, first.run_id)).rejects.toThrow("Run state has no node");
  });

  it("rejects advance reports that do not match the current node or revision", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== "execute_node") throw new Error("Expected the requirements node");
    expect(first.revision).toBe(1);

    await expect(
      advance(root, first.run_id, { status: "completed", summary: "Wrong node" }, "solution", 1),
    ).rejects.toThrow("Stale report");

    await expect(
      advance(root, first.run_id, { status: "completed", summary: "Wrong revision" }, "requirements", 99),
    ).rejects.toThrow("Stale report");

    await expect(
      advance(root, first.run_id, { status: "completed", summary: "Missing fence" }),
    ).rejects.toThrow("Missing --node");

    const next = await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "completed",
      summary: "Requirements confirmed",
    });
    expect(next.action).toBe("execute_node");
  });

  it("rejects an answer from an older waiting round of the same node", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== "execute_node") throw new Error("Expected the requirements node");

    await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "waiting",
      summary: "First round",
      questions: ["第一轮问题"],
    });

    const resumed = await proceed(root, first.run_id);
    expect(resumed.action).toBe("request_input");
    if (resumed.action !== "request_input") throw new Error("Expected replayed input request");
    expect(resumed.revision).toBe(2);

    const secondPause = await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "waiting",
      summary: "Second round",
      questions: ["第二轮问题"],
    });
    expect(secondPause.action).toBe("request_input");
    if (secondPause.action !== "request_input") throw new Error("Expected second pause");
    expect(secondPause.revision).toBe(3);

    await expect(
      advance(
        root,
        first.run_id,
        { status: "completed", summary: "旧答案" },
        "requirements",
        resumed.revision,
      ),
    ).rejects.toThrow("Stale report");

    const latest = await proceed(root, first.run_id);
    expect(latest.action).toBe("request_input");
    if (latest.action !== "request_input") throw new Error("Expected latest input request");
    expect(latest.revision).toBe(3);
    expect(latest.questions).toEqual(["第二轮问题"]);
  });

  it("resumes a waiting node from a new result without marking it finished", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== "execute_node") throw new Error("Expected the requirements node");

    const paused = await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "waiting",
      summary: "Need confirmation",
      questions: ["需求是否已经差不多？"],
    });
    expect(paused.action).toBe("request_input");

    const pausedState = JSON.parse(
      await readFile(
        path.join(root, ".workflow", "runs", first.run_id, "run.json"),
        "utf8",
      ),
    ) as {
      current?: { node: string; status: string; questions: string[] };
      nodes: Record<string, { status: string }>;
    };
    expect(pausedState.nodes.requirements?.status).toBe("waiting");
    expect(pausedState.current).toEqual({
      node: "requirements",
      status: "waiting",
      summary: "Need confirmation",
      questions: ["需求是否已经差不多？"],
    });

    const next = await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "completed",
      summary: "Requirements confirmed",
    });
    expect(next.action).toBe("execute_node");
    if (next.action !== "execute_node") throw new Error("Expected the solution node");
    expect(next.node_id).toBe("solution");
  });

  it("resolves upstream artifacts to their real paths", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== "execute_node") throw new Error("Expected the requirements node");

    const next = await act(root, first.run_id, "requirements", requirementsFiles(), {
      status: "completed",
      summary: "Requirements confirmed",
    });
    expect(next.action).toBe("execute_node");
    if (next.action !== "execute_node") throw new Error("Expected the solution node");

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
    if (first.action !== "execute_node") throw new Error("Expected the requirements node");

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
    if (listed.action !== "choose_workflow") throw new Error("Expected a workflow list");
    expect(listed.workflows.map((workflow) => workflow.id)).toEqual(["broken", "test"]);
    expect(listed.workflows.find((workflow) => workflow.id === "test")?.params).toEqual({
      project_dir: {
        default: "./app",
        description: "WebApp project directory",
      },
    });
    expect(listed.workflows.find((workflow) => workflow.id === "broken")?.params).toEqual({});
  });

  it("uses user-level resources while keeping run state in the workspace", async () => {
    const resourceRoot = await createFixture();
    const workspaceRoot = await mkdtemp(path.join(os.tmpdir(), "workflow-workspace-"));
    temporaryRoots.push(workspaceRoot);
    const skillRoot = workflowSkillRoot(resourceRoot);

    const listed = await chooseWorkflow(skillRoot);
    if (listed.action !== "choose_workflow") {
      throw new Error("Expected a workflow list");
    }
    expect(listed.workflows.map((workflow) => workflow.id)).toEqual(["test"]);

    const first = await startRun({
      workspaceRoot,
      skillRoot,
      workflowName: "test",
    });
    expect(first.action).toBe("execute_node");
    if (first.action !== "execute_node") throw new Error("Expected the first node to execute");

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

function start(root: string) {
  return startRun({
    workspaceRoot: root,
    skillRoot: workflowSkillRoot(root),
    workflowName: "test",
  });
}

function proceed(root: string, runId: string) {
  return continueRun({
    workspaceRoot: root,
    skillRoot: workflowSkillRoot(root),
    runId,
  });
}

function advance(
  root: string,
  runId: string,
  outcome: ReportInput = { status: "completed", summary: "" },
  node?: string,
  revision?: number,
) {
  return advanceRun({
    workspaceRoot: root,
    skillRoot: workflowSkillRoot(root),
    runId,
    status: outcome.status,
    summary: outcome.summary,
    questions: outcome.questions ?? [],
    node,
    revision,
  });
}

async function readRevision(root: string, runId: string): Promise<number> {
  const state = JSON.parse(
    await readFile(path.join(root, ".workflow", "runs", runId, "run.json"), "utf8"),
  ) as { revision: number };
  return state.revision;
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
  project_dir:
    default: ./app
    description: WebApp project directory
nodes:
  - id: requirements
    skill: webapp-requirements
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
