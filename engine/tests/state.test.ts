import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { EngineAction } from "../src/protocol.js";
import { act, start, proceed, requirementsFiles, createFixture } from "./fixture.js";

describe("run state", () => {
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

  it("rejects run ids that would escape the runs directory", async () => {
    const root = await createFixture();
    await expect(proceed(root, "../outside")).rejects.toThrow("Invalid run id");
  });
});
