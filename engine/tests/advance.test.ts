import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { startRun } from "../src/core/commands.js";
import { EngineAction } from "../src/protocol.js";
import { workflowFilePath, act, envFor, start, proceed, advance, readRevision, readRunState, requirementsFiles, solutionFiles, buildFiles, verifyFiles, createFixture } from "./fixture.js";

describe("advance command", () => {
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

    expect(final.action).toBe(EngineAction.RUN_FAILED);
    if (final.action !== EngineAction.RUN_FAILED) throw new Error("Expected workflow failure");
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
    expect(resumed.action).toBe(EngineAction.RUN_FAILED);
    if (resumed.action !== EngineAction.RUN_FAILED) throw new Error("Expected terminal failure");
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
    expect(result.action).toBe(EngineAction.RUN_FAILED);
    if (result.action !== EngineAction.RUN_FAILED) throw new Error("Expected dispatch failure");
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

    expect(result.action).toBe(EngineAction.RUN_FAILED);
    if (result.action !== EngineAction.RUN_FAILED) throw new Error("Expected workflow failure");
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

    expect(result.action).toBe(EngineAction.RUN_FAILED);
    if (result.action !== EngineAction.RUN_FAILED) throw new Error("Expected workflow failure");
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

    expect(result.action).toBe(EngineAction.RUN_FAILED);
    if (result.action !== EngineAction.RUN_FAILED) throw new Error("Expected workflow failure");
    expect(result.error).toContain("must contain at least one non-empty file");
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
});
