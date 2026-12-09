import { describe, expect, it } from "vitest";
import { inspectWorkflowText } from "../src/definition/inspect.ts";
import type { WorkflowCheck } from "../src/definition/check.ts";
import {
  bundleChecks,
  lintChecks,
  snapshotChecks,
  startChecks,
} from "../src/validation/scenarios.ts";
import { skillDoc } from "./fixture.ts";

/** 与 validation/scenarios.ts 顶部的场景表逐列对应。 */

const codes = (yaml: string, checks: readonly WorkflowCheck[]) =>
  inspectWorkflowText(yaml, checks).diagnostics.map((diagnostic) => diagnostic.code);

const NODE = `
id: sample
nodes:
  - id: write
    skill: kw-sample-writer
    branch: { done: $end, again: write }
    max_visits: 2
    inputs:
      topic: x
    outputs:
      draft: { path: out/draft.md }
`;
const BROKEN_GRAPH = `id: sample\nnodes:\n  - id: a\n    skill: kw-sample-a\n    next: ghost\n`;
const OFF_CONVENTION = `id: orchestrate\nnodes:\n  - id: a\n    skill: writer\n`;
const VALID_DOC = skillDoc("kw-sample-writer", { io: ["topic", "draft"], branches: ["done", "again"] });

describe("startChecks", () => {
  it("runs graph rules, skill existence and id = file name, but no conventions", () => {
    expect(codes(BROKEN_GRAPH, startChecks({ name: "sample" }))).toEqual(["unknown_target"]);
    expect(codes(NODE, startChecks({ name: "sample", skillExists: () => false }))).toEqual(["missing_skill"]);
    expect(codes(NODE, startChecks({ name: "other" }))).toEqual(["workflow_id_mismatch"]);
    expect(codes(OFF_CONVENTION, startChecks({ name: "orchestrate" }))).toEqual([]);
  });
});

describe("snapshotChecks", () => {
  it("runs no rules beyond structure", () => {
    expect(snapshotChecks).toEqual([]);
    expect(inspectWorkflowText(BROKEN_GRAPH, snapshotChecks).success).toBe(true);
  });
});

describe("lintChecks", () => {
  it("adds naming and doc rules on top of the run rules, without id = file name", () => {
    expect(codes(OFF_CONVENTION, lintChecks({}))).toEqual(["invalid_skill_name", "reserved_workflow_id"]);
    expect(codes(NODE, lintChecks({ skillExists: () => false }))).toEqual(["missing_skill"]);
    expect(codes(NODE, lintChecks({ readSkill: () => "broken" }))).toContain("skill_doc_missing_section");
    expect(codes(NODE, lintChecks({ readSkill: () => VALID_DOC }))).toEqual([]);
  });

  it("does not run conventions when the graph is broken", () => {
    const yaml = `id: w\nnodes:\n  - id: a\n    skill: writer\n    next: ghost\n`;
    expect(codes(yaml, lintChecks({}))).toEqual(["unknown_target"]);
  });
});

describe("bundleChecks", () => {
  it("runs the same rules as lint", () => {
    for (const yaml of [BROKEN_GRAPH, OFF_CONVENTION, NODE]) {
      expect(codes(yaml, bundleChecks({}))).toEqual(codes(yaml, lintChecks({})));
    }
    expect(codes(NODE, bundleChecks({ readSkill: () => "broken" }))).toContain("skill_doc_missing_section");
  });
});
