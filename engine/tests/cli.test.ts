import { describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { main, parseNodeReport } from "../src/cli.js";
import { EngineAction } from "../src/protocol.js";
import { act, envFor, start, advance, readRevision, createFixture, startBranchWorkflow, createBranchFixture } from "./fixture.js";

describe("engine cli", () => {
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
        envFor(root),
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

  it("ignores extra arguments and unknown options in CLI commands", async () => {
    const root = await createFixture();
    const stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);

    try {
      const exitCode = await main(
        ["start", "test", "project_dir=./app", "--unknown", "value"],
        envFor(root),
      );
      expect(exitCode).toBe(0);
      expect(await main(["bogus"], envFor(root)))
        .toBe(1);
    } finally {
      stdout.mockRestore();
      stderr.mockRestore();
    }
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
        envFor(root),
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
        envFor(root),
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
});
