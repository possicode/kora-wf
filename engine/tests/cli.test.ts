import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "../src/cli/main.js";
import { parseNodeReport, parseParams } from "../src/cli/parse.js";
import { EngineAction, ReportStatus } from "../src/protocol/commands.js";
import { ErrorCode } from "../src/protocol/errors.js";
import { BRANCH, LINEAR, createRoot, envFor, writeOutputs } from "./fixture.js";

let stdout = "";

beforeEach(() => {
  stdout = "";
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    stdout += String(chunk);
    return true;
  });
  vi.spyOn(process.stderr, "write").mockReturnValue(true);
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function cli(root: string, ...args: string[]) {
  stdout = "";
  const code = await main(args, envFor(root));
  return { code, output: JSON.parse(stdout) as Record<string, unknown> };
}

describe("cli", () => {
  it("drives a run through start, advance and continue", async () => {
    const root = await createRoot({ branch: BRANCH });
    const started = await cli(root, "start", "branch");
    expect(started).toMatchObject({ code: 0, output: { action: EngineAction.EXECUTE_NODE } });
    const handoff = started.output as { run_id: string; ticket: string; output_directory: string };

    await writeOutputs(handoff, { "decision.md": "x" });
    const advanced = await cli(
      root,
      "advance",
      handoff.run_id,
      "--ticket",
      handoff.ticket,
      "--status",
      "completed",
      "--branch",
      "left",
    );
    expect(advanced.output).toMatchObject({ action: EngineAction.EXECUTE_NODE, node_id: "left" });

    const continued = await cli(root, "continue", handoff.run_id);
    expect(continued.output).toEqual(advanced.output);
  });

  it("ignores unknown options and extra arguments", async () => {
    const root = await createRoot({ linear: LINEAR });
    const result = await cli(root, "start", "linear", "extra", "--unknown", "value", "--param", "project_dir=./web");
    expect(result.code).toBe(0);
    expect(result.output.action).toBe(EngineAction.EXECUTE_NODE);
  });

  it("prints coded errors and exits with 1", async () => {
    const root = await createRoot({ linear: LINEAR });
    expect(await cli(root, "start", "ghost")).toMatchObject({
      code: 1,
      output: { error: { code: ErrorCode.NOT_FOUND } },
    });
    expect(await cli(root, "advance", "run-1")).toMatchObject({
      code: 1,
      output: { error: { code: ErrorCode.INVALID_INPUT } },
    });
    expect(await cli(root, "advance", "run-1", "--status", "waiting")).toMatchObject({
      code: 1,
      output: { error: { code: ErrorCode.INVALID_INPUT, message: expect.stringMatching(/--question/) } },
    });
    expect(await cli(root, "answer", "run-1", "--text", "  ")).toMatchObject({
      code: 1,
      output: { error: { code: ErrorCode.INVALID_INPUT } },
    });
  });

  it("lists workflows", async () => {
    const root = await createRoot({ linear: LINEAR, branch: BRANCH });
    const result = await cli(root, "choose");
    expect(result.output).toMatchObject({
      action: EngineAction.CHOOSE_WORKFLOW,
      workflows: [{ id: "branch" }, { id: "linear", params: { project_dir: { default: "./app" } } }],
    });
  });
});

describe("cli parsing", () => {
  it("reads only the fields each status needs", () => {
    expect(parseNodeReport({ status: "completed", question: "ignored", branch: " left " })).toEqual({
      status: ReportStatus.COMPLETED,
      branch: "left",
    });
    expect(parseNodeReport({ status: "failed", error: "x", branch: "ignored" })).toEqual({
      status: ReportStatus.FAILED,
      error: "x",
    });
    expect(() => parseNodeReport({ status: "done" })).toThrow(/Invalid report status/);
  });

  it("parses key=value params and rejects duplicates", () => {
    expect(parseParams(["a=1", "b=x=y"])).toEqual({ a: "1", b: "x=y" });
    expect(() => parseParams(["a=1", "a=2"])).toThrow(/Duplicate/);
    expect(() => parseParams(["=1"])).toThrow(/key=value/);
  });
});
