import { describe, expect, it } from "vitest";
import YAML from "yaml";
import {
  CheckStage,
  DiagnosticCode,
  DiagnosticResult,
  type WorkflowCheck,
  runChecks,
} from "../src/definition/check.ts";
import { dominators } from "../src/definition/graph.ts";
import {
  formatDiagnostic,
  inspectWorkflow,
  inspectWorkflowText,
  parseWorkflow,
} from "../src/definition/inspect.ts";
import { resolveWorkflowParams } from "../src/definition/params.ts";
import { listWorkflows, loadWorkflow } from "../src/definition/source.ts";
import * as entry from "../src/index.ts";
import { parseReference, substituteTemplates } from "../src/definition/templates.ts";
import { EngineError, ErrorCode } from "../src/protocol/errors.ts";
import {
  boundedLoops,
  graphChecks,
  skillsExist,
  validReferences,
} from "../src/validation/rules/index.ts";
import { bundleChecks, startChecks } from "../src/validation/scenarios.ts";
import { BRANCH, LINEAR, LOOP, createRoot, writeWorkflow } from "./fixture.ts";

/** 本文件测单条规则，不测场景组合：图、引用、循环三类运行规则（场景见 validation.test.ts）。 */
const RULES: readonly WorkflowCheck[] = [...graphChecks, validReferences, boundedLoops];

function parse(yaml: string) {
  return parseWorkflow(YAML.parse(yaml), "test.yaml", RULES);
}

function checkWorkflow(workflow: ReturnType<typeof parse>) {
  return runChecks(workflow, RULES);
}

function expectInvalid(yaml: string, message: RegExp): void {
  let caught: unknown;
  try {
    parse(yaml);
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(EngineError);
  expect((caught as EngineError).code).toBe(ErrorCode.WORKFLOW_INVALID);
  expect((caught as EngineError).message).toMatch(message);
}

describe("workflow schema", () => {
  it("accepts linear, branching and looping workflows", () => {
    expect(parse(LINEAR).nodes.map((node) => node.id)).toEqual(["plan", "build", "verify"]);
    expect(parse(BRANCH).nodes).toHaveLength(4);
    expect(parse(LOOP).nodes.find((node) => node.id === "review")?.branch).toEqual({
      approved: "$end",
      revise: "fix",
    });
  });

  it("fills output defaults", () => {
    const build = parse(LINEAR).nodes[1];
    expect(build?.outputs.report).toEqual({ path: "report.md", type: "file", required: true });
    expect(build?.outputs.extra?.required).toBe(false);
    expect(build?.skill_dependencies).toEqual([]);
  });

  it("parses and validates external skills", () => {
    const workflow = parse(
      `id: w\nnodes:\n  - id: a\n    skill: kw-w-a\n    skill_dependencies: [antv-g2-chart, iwiki-doc]\n`,
    );
    expect(workflow.nodes[0]?.skill_dependencies).toEqual(["antv-g2-chart", "iwiki-doc"]);
    expectInvalid(
      `id: w\nnodes:\n  - id: a\n    skill: kw-w-a\n    skill_dependencies: [Antv-G2]\n`,
      /External skill name/,
    );
    expectInvalid(
      `id: w\nnodes:\n  - id: a\n    skill: kw-w-a\n    skill_dependencies: [antv-g2-chart, antv-g2-chart]\n`,
      /duplicate external skill/,
    );
    expectInvalid(
      `id: w\nnodes:\n  - id: a\n    skill: kw-w-a\n    skill_dependencies: [kw-w-a]\n`,
      /cannot use its own skill/,
    );
  });

  it("rejects unknown fields, next: $end and next together with branch", () => {
    expectInvalid(`id: w\nnodes:\n  - id: a\n    skill: s\n    needs: [b]\n`, /needs/);
    expectInvalid(`id: w\nnodes:\n  - id: a\n    skill: s\n    next: $end\n`, /omit next/);
    expectInvalid(
      `id: w\nnodes:\n  - id: a\n    skill: s\n    next: b\n    branch: { x: b, y: $end }\n  - id: b\n    skill: s\n`,
      /at most one of next \/ branch/,
    );
  });

  it("accepts positive integer max_visits only", () => {
    const node = (value: string) => `id: w\nnodes:\n  - id: a\n    skill: s\n    max_visits: ${value}\n`;
    expect(parse(node("3")).nodes[0]?.max_visits).toBe(3);
    expect(parse(LINEAR).nodes[0]?.max_visits).toBeUndefined();
    expectInvalid(node("0"), /max_visits/);
    expectInvalid(node("1.5"), /max_visits/);
  });

  it("rejects escaping and overlapping output paths", () => {
    expectInvalid(
      `id: w\nnodes:\n  - id: a\n    skill: s\n    outputs:\n      x: { path: ../x.md }\n`,
      /inside the node output directory/,
    );
    expectInvalid(
      `id: w\nnodes:\n  - id: a\n    skill: s\n    outputs:\n      x: { path: dir, type: directory }\n      y: { path: dir/y.md }\n`,
      /overlapping/,
    );
  });
});

describe("control graph validation", () => {
  it("rejects unknown targets and duplicate ids", () => {
    expectInvalid(`id: w\nnodes:\n  - id: a\n    skill: s\n    next: ghost\n`, /unknown node "ghost"/);
    expectInvalid(`id: w\nnodes:\n  - id: a\n    skill: s\n  - id: a\n    skill: s\n`, /Duplicate/);
  });

  it("rejects nodes unreachable from the first node", () => {
    expectInvalid(`id: w\nnodes:\n  - id: a\n    skill: s\n  - id: b\n    skill: s\n`, /unreachable.*"b"/);
  });

  it("rejects cycles without an exit", () => {
    expectInvalid(
      `id: w\nnodes:\n  - id: a\n    skill: s\n    next: b\n  - id: b\n    skill: s\n    next: a\n`,
      /never reach the end/,
    );
  });

  it("computes dominators on cyclic graphs", () => {
    const dom = dominators(parse(LOOP));
    expect([...(dom.get("fix") ?? [])].sort()).toEqual(["draft", "fix", "review"]);
    expect([...(dom.get("review") ?? [])].sort()).toEqual(["draft", "review"]);
  });
});

describe("input references", () => {
  const withInputs = (inputs: string, extra = "") => `
id: w
params:
  given: { default: x }
  maybe: {}
nodes:
  - id: a
    skill: s
    branch: { left: b, right: c }
    outputs:
      out: { path: out.md }
      opt: { path: opt.md, required: false }
  - id: b
    skill: s
    next: d
    outputs:
      out: { path: out.md }
  - id: c
    skill: s
    next: d
  - id: d
    skill: s
    inputs:
${inputs}
${extra}`;

  it("accepts dominating, optional and self references", () => {
    expect(() =>
      parse(
        withInputs(`      x: \${nodes.a.outputs.out}
      y: \${nodes.b.outputs.out?}
      z: \${nodes.a.outputs.opt?}
      w: \${params.maybe?}
      v: "dir=\${params.given}"
      self: \${nodes.d.outputs.out?}`, `    outputs:\n      out: { path: out.md }`),
      ),
    ).not.toThrow();
  });

  it("requires ? for outputs that may be absent", () => {
    expectInvalid(withInputs(`      x: \${nodes.b.outputs.out}`), /not on every path.*append "\?"/);
    expectInvalid(withInputs(`      x: \${nodes.a.outputs.opt}`), /optional output/);
    expectInvalid(
      withInputs(`      x: \${nodes.d.outputs.out}`, `    outputs:\n      out: { path: out.md }`),
      /its own output/,
    );
    expectInvalid(withInputs(`      x: \${params.maybe}`), /may be absent/);
  });

  it("rejects optional references embedded in strings and unknown names", () => {
    expectInvalid(withInputs(`      x: "a-\${nodes.b.outputs.out?}"`), /whole input value/);
    expectInvalid(withInputs(`      x: \${params.ghost}`), /unknown parameter/);
    expectInvalid(withInputs(`      x: \${nodes.a.outputs.ghost}`), /undeclared output/);
    expectInvalid(withInputs(`      x: \${env.HOME}`), /unknown expression/);
  });

  it("substitutes whole and embedded templates", () => {
    const value = substituteTemplates(
      { whole: "${params.n}", text: "n=${params.n}", list: ["${params.o?}"] },
      (reference) => (reference.kind === "param" && reference.name === "n" ? 3 : null),
    );
    expect(value).toEqual({ whole: 3, text: "n=3", list: [null] });
    expect(parseReference(" nodes.a.outputs.b ? ")).toMatchObject({
      kind: "output",
      optional: true,
      node: "a",
      output: "b",
    });
  });
});

describe("workflow params", () => {
  const workflow = parse(`
id: w
params:
  name: { default: app }
  count: { default: 2 }
  flag: { default: false }
  config: { default: { a: 1 } }
  token: { required: true }
nodes:
  - id: a
    skill: s
`);

  it("parses strings by the declared default type and ignores undeclared keys", () => {
    expect(
      resolveWorkflowParams(workflow, {
        count: "5",
        flag: "true",
        config: "{ b: 2 }",
        token: "t",
        ghost: "x",
      }),
    ).toEqual({ name: "app", count: 5, flag: true, config: { b: 2 }, token: "t" });
  });

  it("reports missing and malformed values as invalid input", () => {
    expect(() => resolveWorkflowParams(workflow, {})).toThrow(/Missing required parameter: token/);
    expect(() => resolveWorkflowParams(workflow, { token: "t", count: "x" })).toThrow(/number/);
  });
});

describe("workflow sources", () => {
  it("lists and loads workflows from the workflow directory", async () => {
    const root = await createRoot({ linear: LINEAR });
    const { writeFile } = await import("node:fs/promises");
    const dir = `${root}/workflows`;
    await writeFile(`${dir}/broken.yaml`, "id: broken\nnodes: oops\n");
    await writeFile(`${dir}/loop.yaml`, LOOP);

    const listed = await listWorkflows(dir);
    expect(listed.map((summary) => summary.id)).toEqual(["broken", "linear", "loop"]);
    expect(listed.find((summary) => summary.id === "linear")?.source).toBe(`${dir}/linear.yaml`);

    const loaded = await loadWorkflow(dir, "linear", startChecks({ name: "linear" }));
    expect(loaded.workflow.params.project_dir?.default).toBe("./app");
    await expect(loadWorkflow(dir, "broken", startChecks({ name: "broken" }))).rejects.toMatchObject({
      code: ErrorCode.WORKFLOW_INVALID,
    });
    await expect(loadWorkflow(dir, "ghost", startChecks({ name: "ghost" }))).rejects.toMatchObject({
      code: ErrorCode.NOT_FOUND,
    });
  });

  it("rejects a workflow whose id does not match the file name under startChecks", async () => {
    const root = await createRoot();
    await writeWorkflow(root, "other", LINEAR);
    await expect(loadWorkflow(`${root}/workflows`, "other", startChecks({ name: "other" }))).rejects.toMatchObject({
      code: ErrorCode.WORKFLOW_INVALID,
      message: expect.stringMatching(/does not match file name "other"/),
    });
  });
});

describe("workflow inspection", () => {
  const codes = (text: string, checks: readonly WorkflowCheck[] = RULES) =>
    inspectWorkflowText(text, checks).diagnostics.map((diagnostic) => diagnostic.code);

  it("collects every graph error at once, with node and path", () => {
    const inspection = inspectWorkflowText(
      `id: w\nnodes:\n  - id: a\n    skill: s\n    next: ghost\n  - id: b\n    skill: s\n    next: nobody\n`,
      RULES,
    );
    expect(inspection.success).toBe(false);
    if (inspection.success) return;
    expect(inspection.diagnostics).toEqual([
      expect.objectContaining({ code: "unknown_target", node_id: "a", path: "nodes[0].next" }),
      expect.objectContaining({ code: "unknown_target", node_id: "b", path: "nodes[1].next" }),
    ]);
  });

  it("reports structure and YAML syntax problems as diagnostics", () => {
    const structure = inspectWorkflowText(`id: w\nnodes:\n  - id: a\n    skil: s\n`, RULES);
    expect(structure.success).toBe(false);
    if (!structure.success) expect(structure.diagnostics.map((diagnostic) => diagnostic.path)).toContain("nodes[0].skill");
    expect(codes("id: [")).toEqual(["invalid_structure"]);
  });

  it("aggregates several reference errors into one thrown message", () => {
    expectInvalid(
      `id: w\nnodes:\n  - id: a\n    skill: s\n    inputs:\n      x: \${params.ghost}\n      y: \${env.HOME}\n`,
      /unknown parameter[\s\S]*unknown expression/,
    );
  });

  it("warns about loops without max_visits but still accepts them", () => {
    const loop = inspectWorkflowText(LOOP, RULES);
    expect(loop.success).toBe(true);
    expect(loop.diagnostics).toEqual([
      expect.objectContaining({ code: "unbounded_loop", severity: "warning" }),
    ]);
    expect(checkWorkflow(parse(LOOP))).toEqual([
      expect.objectContaining({ code: "unbounded_loop", severity: "warning" }),
    ]);

    const bounded = LOOP.replace("    skill: reviewer\n", "    skill: reviewer\n    max_visits: 3\n");
    expect(checkWorkflow(parse(bounded))).toEqual([]);
  });

  it("warns when several branch keys lead to the same target", () => {
    const workflow = parse(`id: w\nnodes:\n  - id: a\n    skill: s\n    branch: { ok: $end, fine: $end }\n`);
    expect(checkWorkflow(workflow)).toEqual([
      expect.objectContaining({ code: "duplicate_branch_target", node_id: "a", severity: "warning" }),
    ]);
  });

  it("checks skills through the host callback", () => {
    expect(codes(LINEAR, [skillsExist((skill) => skill !== "builder")])).toEqual([
      "missing_skill",
    ]);
    expect(codes(LINEAR, [skillsExist(() => true)])).toEqual([]);
  });

  it("stops at the first stage that reports an error", () => {
    const calls: string[] = [];
    const probe = (stage: CheckStage, name: string, fail: boolean): WorkflowCheck => ({
      stage,
      run: () => {
        calls.push(name);
        return fail ? [DiagnosticResult.error(DiagnosticCode.DUPLICATE_NODE_ID, name)] : [];
      },
    });
    const diagnostics = runChecks(parse(LINEAR), [
      probe(CheckStage.SEMANTICS, "semantics", false),
      probe(CheckStage.SHAPE, "shape-a", true),
      probe(CheckStage.SHAPE, "shape-b", true),
      probe(CheckStage.CONNECTIVITY, "connectivity", false),
    ]);
    expect(calls).toEqual(["shape-a", "shape-b"]);
    expect(diagnostics.map((diagnostic) => diagnostic.message)).toEqual(["shape-a", "shape-b"]);
  });

  it("parses structure only when no checks are given, as for run snapshots", () => {
    const broken = YAML.parse(`id: w\nnodes:\n  - id: a\n    skill: s\n    next: ghost\n`);
    expect(inspectWorkflow(broken, []).success).toBe(true);
    expect(inspectWorkflow(broken, RULES).success).toBe(false);
    expect(inspectWorkflow({ id: "w", nodes: [] }, []).success).toBe(false);
  });

  it("keeps output paths that differ only by case distinct", () => {
    const workflow = parse(
      `id: w\nnodes:\n  - id: a\n    skill: s\n    outputs:\n      x: { path: A.md }\n      y: { path: a.md }\n`,
    );
    expect(workflow.nodes[0]?.outputs).toMatchObject({
      x: { path: "A.md" },
      y: { path: "a.md" },
    });
  });

  it("exposes only the inspection entry and the bundle scenario from the engine entry", () => {
    expect(entry.inspectWorkflowText).toBe(inspectWorkflowText);
    expect(entry.formatDiagnostic).toBe(formatDiagnostic);
    expect(entry.bundleChecks).toBe(bundleChecks);
    for (const internal of [
      "inspectWorkflow",
      "startChecks",
      "lintChecks",
      "snapshotChecks",
      "authoringChecks",
      "runChecks",
      "graphChecks",
    ]) {
      expect(entry).not.toHaveProperty(internal);
    }
  });
});
