import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { scanOutputs, verifyArtifact } from "../src/artifacts/scan.ts";
import { ArtifactType } from "../src/protocol/context.ts";
import { ErrorCode } from "../src/protocol/errors.ts";
import { applyEvents, initialState } from "../src/run/apply.ts";
import { type RunEvent, RunEventType } from "../src/run/events.ts";
import { assertRunInvariants } from "../src/run/invariants.ts";
import {
  activeSteps,
  headStep,
  latestCompleted,
  latestOutputs,
  runStatus,
  ticketOf,
} from "../src/run/query.ts";
import { type RunState, RunStatus, StepStatus } from "../src/run/schema.ts";
import { createRoot } from "./fixture.ts";

const AT = "2026-12-01T00:00:00.000Z";
const file = (name: string) => ({ path: `/out/${name}`, type: ArtifactType.FILE });

function timeline(events: RunEvent[]): RunState {
  return applyEvents(
    initialState({
      runId: "r",
      title: "测试 run",
      workflowId: "w",
      workspaceRoot: "/ws",
      params: {},
      at: AT,
    }),
    events,
  );
}

describe("timeline apply and queries", () => {
  it("derives head, status and ticket from the steps", () => {
    const state = timeline([
      { type: RunEventType.STEP_STARTED, node: "a", at: AT },
      { type: RunEventType.STEP_COMPLETED, outputs: { doc: file("a1") }, at: AT },
      { type: RunEventType.STEP_STARTED, node: "b", at: AT },
    ]);
    expect(headStep(state)).toMatchObject({ seq: 2, node: "b", status: StepStatus.RUNNING });
    expect(runStatus(state)).toBe(RunStatus.ACTIVE);
    expect(ticketOf(headStep(state))).toBe("2.0");
  });

  it("changes the ticket when a question is answered", () => {
    const state = timeline([
      { type: RunEventType.STEP_STARTED, node: "a", at: AT },
      { type: RunEventType.STEP_WAITING, question: "Q1?", outputs: { doc: file("a1") } },
      { type: RunEventType.STEP_ANSWERED, answer: "A1" },
      { type: RunEventType.STEP_WAITING, question: "Q2?", outputs: { doc: file("a2") } },
    ]);
    const step = headStep(state);
    expect(step.status).toBe(StepStatus.WAITING);
    expect(step.interactions).toEqual([{ question: "Q1?", answer: "A1" }, { question: "Q2?" }]);
    expect(step.outputs).toEqual({ doc: file("a2") });
    expect(ticketOf(step)).toBe("1.1");
  });

  it("rewinds by superseding the target step and everything after it", () => {
    const state = timeline([
      { type: RunEventType.STEP_STARTED, node: "a", at: AT },
      { type: RunEventType.STEP_COMPLETED, outputs: { doc: file("a1") }, at: AT },
      { type: RunEventType.STEP_STARTED, node: "b", at: AT },
      { type: RunEventType.STEP_COMPLETED, outputs: { doc: file("b1") }, at: AT },
      { type: RunEventType.STEP_STARTED, node: "c", at: AT },
      { type: RunEventType.STEP_FAILED, error: "boom", outputs: {}, at: AT },
      { type: RunEventType.REWOUND, fromSeq: 2 },
      { type: RunEventType.STEP_STARTED, node: "b", at: AT },
    ]);
    expect(state.steps.map((step) => step.superseded_by)).toEqual([undefined, 4, 4, undefined]);
    expect(activeSteps(state).map((step) => step.node)).toEqual(["a", "b"]);
    expect(latestCompleted(state, "b")).toBeUndefined();
    expect(latestOutputs(state)).toEqual({ "a.doc": file("a1") });
    expect(() => assertRunInvariants(state)).not.toThrow();
  });

  it("reports the latest completed outputs of each node", () => {
    const state = timeline([
      { type: RunEventType.STEP_STARTED, node: "a", at: AT },
      { type: RunEventType.STEP_COMPLETED, outputs: { doc: file("a1"), opt: file("o1") }, at: AT },
      { type: RunEventType.STEP_STARTED, node: "a", at: AT },
      { type: RunEventType.STEP_COMPLETED, outputs: { doc: file("a2") }, at: AT },
    ]);
    expect(latestOutputs(state)).toEqual({ "a.doc": file("a2") });
    expect(runStatus(state)).toBe(RunStatus.SUCCEEDED);
  });

  it("detects broken timelines", () => {
    const valid = timeline([
      { type: RunEventType.STEP_STARTED, node: "a", at: AT },
      { type: RunEventType.STEP_FAILED, error: "x", outputs: {}, at: AT },
      { type: RunEventType.STEP_STARTED, node: "b", at: AT },
    ]);
    expect(() => assertRunInvariants(valid)).toThrow(/step 1 is failed/);
    expect(() => assertRunInvariants(timeline([]))).toThrow(/empty/);
    const renumbered = { ...valid, steps: [{ ...valid.steps[0]!, seq: 3 }] };
    expect(() => assertRunInvariants(renumbered)).toThrow(
      expect.objectContaining({ code: ErrorCode.RUN_CORRUPTED, message: expect.stringMatching(/seq 3/) }),
    );
  });
});

describe("artifact checks", () => {
  it("scans required and optional outputs by type", async () => {
    const root = await createRoot();
    const out = path.join(root, "out");
    await mkdir(path.join(out, "dir", "nested"), { recursive: true });
    await writeFile(path.join(out, "doc.md"), "# doc");
    await writeFile(path.join(out, "empty.md"), "");
    await writeFile(path.join(out, "dir", "nested", "a.md"), "a");
    await mkdir(path.join(out, "hollow"), { recursive: true });

    const scan = await scanOutputs(out, {
      doc: { path: "doc.md", type: ArtifactType.FILE, required: true },
      dir: { path: "dir", type: ArtifactType.DIRECTORY, required: true },
      missing: { path: "missing.md", type: ArtifactType.FILE, required: true },
      optional: { path: "optional.md", type: ArtifactType.FILE, required: false },
      empty: { path: "empty.md", type: ArtifactType.FILE, required: false },
      hollow: { path: "hollow", type: ArtifactType.DIRECTORY, required: true },
      wrong: { path: "doc.md/x", type: ArtifactType.FILE, required: false },
    });

    expect(Object.keys(scan.outputs).sort()).toEqual(["dir", "doc"]);
    expect(scan.outputs.doc).toEqual({ path: path.join(out, "doc.md"), type: ArtifactType.FILE });
    expect(scan.issues).toEqual([
      `Missing output "missing" at missing.md`,
      `Output "empty" must be a non-empty file: empty.md`,
      `Output "hollow" must contain at least one non-empty file: hollow`,
    ]);
  });

  it("verifies recorded artifacts", async () => {
    const root = await createRoot();
    const doc = path.join(root, "doc.md");
    await writeFile(doc, "x");
    expect(await verifyArtifact({ path: doc, type: ArtifactType.FILE })).toBeUndefined();
    expect(await verifyArtifact({ path: doc, type: ArtifactType.DIRECTORY })).toBe(
      "must be a directory",
    );
    expect(await verifyArtifact({ path: `${doc}.gone`, type: ArtifactType.FILE })).toBe(
      "no longer exists",
    );
  });
});
