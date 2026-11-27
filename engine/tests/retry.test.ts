import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { EngineAction } from "../src/protocol.js";
import { act, start, retryNode, readRunState, requirementsFiles, solutionFiles, buildFiles, verifyFiles, completeWorkflow, createFixture, startBranchWorkflow, createBranchFixture } from "./fixture.js";

describe("retry command", () => {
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
    expect(initial.action).toBe(EngineAction.RUN_SUCCEEDED);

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
    expect(final.action).toBe(EngineAction.RUN_SUCCEEDED);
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
});
