import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "../src/cli/main.ts";
import { parseNodeReport, parseParams } from "../src/cli/parse.ts";
import {
  ANSWER_PLACEHOLDER,
  ERROR_PLACEHOLDER,
  EngineAction,
  type ExecuteNext,
  QUESTION_PLACEHOLDER,
  ReportStatus,
  type RequestNext,
} from "../src/protocol/commands.ts";
import { ErrorCode } from "../src/protocol/errors.ts";
import { BRANCH, LINEAR, createRoot, envFor, writeOutputs } from "./fixture.ts";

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

/** 模拟 shell 拆分模板：按空白切分，双引号内整体保留。 */
function split(command: string): string[] {
  return Array.from(command.matchAll(/"([^"]*)"|(\S+)/g), (match) => match[1] ?? match[2] ?? "");
}

/** 模拟 agent 填写占位符后执行。 */
function fill(template: string, placeholder: string, text: string): string[] {
  expect(template).toContain(`"${placeholder}"`);
  return split(template.replace(placeholder, text));
}

describe("cli", () => {
  it("drives a run through start, advance and continue", async () => {
    const root = await createRoot({ branch: BRANCH });
    const started = await cli(root, "start", "branch", "--title", "分支测试");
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

  it("returns next command templates that run as-is once placeholders are filled", async () => {
    const root = await createRoot({ branch: BRANCH });
    const started = await cli(root, "start", "branch", "--title", "分支测试");
    const handoff = started.output as { run_id: string; ticket: string; output_directory: string };
    const next = started.output.next as ExecuteNext;
    expect(started.output).not.toHaveProperty("branches");
    expect(next).toEqual({
      completed: [
        `advance ${handoff.run_id} --ticket 1.0 --status completed --branch left`,
        `advance ${handoff.run_id} --ticket 1.0 --status completed --branch right`,
      ],
      waiting: `advance ${handoff.run_id} --ticket 1.0 --status waiting --question "<问题>"`,
      failed: `advance ${handoff.run_id} --ticket 1.0 --status failed --error "<原因>"`,
    });

    const asked = await cli(root, ...fill(next.waiting, QUESTION_PLACEHOLDER, "要哪边？"));
    expect(asked.output).toMatchObject({ action: EngineAction.REQUEST_INPUT, question: "要哪边？" });
    const answerNext = asked.output.next as RequestNext;
    expect(answerNext.answer).toBe(`answer ${handoff.run_id} --ticket 1.0 --text "<用户原话>"`);

    const resumed = await cli(root, ...fill(answerNext.answer, ANSWER_PLACEHOLDER, "右边"));
    expect(resumed.output).toMatchObject({ action: EngineAction.EXECUTE_NODE, ticket: "1.1" });

    await writeOutputs(handoff, { "decision.md": "x" });
    const right = await cli(root, ...split((resumed.output.next as ExecuteNext).completed[1] ?? ""));
    expect(right.output).toMatchObject({ action: EngineAction.EXECUTE_NODE, node_id: "right" });
    const rightNext = right.output.next as ExecuteNext;
    expect(rightNext.completed).toEqual([`advance ${handoff.run_id} --ticket 2.0 --status completed`]);

    const merge = await cli(root, ...split(rightNext.completed[0] ?? ""));
    const failed = await cli(root, ...fill((merge.output.next as ExecuteNext).failed, ERROR_PLACEHOLDER, "坏了"));
    expect(failed.output).toMatchObject({ action: EngineAction.RUN_FAILED, error: "坏了" });
    expect(failed.output).not.toHaveProperty("next");
  });

  it("ignores unknown options and extra arguments", async () => {
    const root = await createRoot({ linear: LINEAR });
    const result = await cli(
      root,
      "start",
      "linear",
      "--title",
      "忽略未知选项",
      "extra",
      "--unknown",
      "value",
      "--param",
      "project_dir=./web",
    );
    expect(result.code).toBe(0);
    expect(result.output.action).toBe(EngineAction.EXECUTE_NODE);
  });

  it("prints coded errors and exits with 1", async () => {
    const root = await createRoot({ linear: LINEAR });
    expect(await cli(root, "start", "linear")).toMatchObject({
      code: 1,
      output: { error: { code: ErrorCode.INVALID_INPUT, message: expect.stringMatching(/--title/) } },
    });
    expect(await cli(root, "start", "linear", "--title", "  ")).toMatchObject({
      code: 1,
      output: { error: { code: ErrorCode.INVALID_INPUT } },
    });
    expect(await cli(root, "start", "ghost", "--title", "x")).toMatchObject({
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
