import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { EngineAction } from "../src/protocol.js";
import { workflowFilePath, act, start, proceed, advance, readRunState, requirementsFiles, solutionFiles, buildFiles, verifyFiles, createFixture } from "./fixture.js";

describe("continue command", () => {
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
    expect(final.action).toBe(EngineAction.RUN_SUCCEEDED);
    if (final.action !== EngineAction.RUN_SUCCEEDED) throw new Error("Expected workflow success");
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
    expect(again.action).toBe(EngineAction.RUN_SUCCEEDED);

    const resumed = await proceed(root, first.run_id);
    expect(resumed.action).toBe(EngineAction.RUN_SUCCEEDED);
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
    expect(resumed.action).toBe(EngineAction.RUN_SUCCEEDED);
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
});
