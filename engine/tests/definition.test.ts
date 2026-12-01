import { describe, expect, it } from "vitest";
import YAML from "yaml";
import { dominators } from "../src/definition/graph.js";
import { resolveWorkflowParams } from "../src/definition/params.js";
import { listWorkflows, loadWorkflow, parseWorkflow } from "../src/definition/source.js";
import { parseReference, substituteTemplates } from "../src/definition/templates.js";
import { EngineError, ErrorCode } from "../src/protocol/errors.js";
import { BRANCH, LINEAR, LOOP, createRoot, writeWorkflow } from "./fixture.js";

function parse(yaml: string) {
  return parseWorkflow(YAML.parse(yaml), "test.yaml");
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
  it("searches directories in order and lists each id once", async () => {
    const root = await createRoot({ linear: LINEAR });
    const userDir = `${root}/user`;
    const { mkdir, writeFile } = await import("node:fs/promises");
    await mkdir(userDir, { recursive: true });
    await writeFile(`${userDir}/linear.yaml`, LINEAR.replace("default: ./app", "default: ./user"));
    await writeFile(`${userDir}/broken.yaml`, "id: broken\nnodes: oops\n");
    await writeFile(`${userDir}/loop.yaml`, LOOP);

    const dirs = [`${root}/workflows`, userDir];
    const listed = await listWorkflows(dirs);
    expect(listed.map((summary) => summary.id)).toEqual(["broken", "linear", "loop"]);
    expect(listed.find((summary) => summary.id === "linear")?.source).toBe(
      `${root}/workflows/linear.yaml`,
    );

    const loaded = await loadWorkflow(dirs, "linear");
    expect(loaded.workflow.params.project_dir?.default).toBe("./app");
    await expect(loadWorkflow(dirs, "broken")).rejects.toMatchObject({
      code: ErrorCode.WORKFLOW_INVALID,
    });
    await expect(loadWorkflow(dirs, "ghost")).rejects.toMatchObject({ code: ErrorCode.NOT_FOUND });
  });

  it("requires the workflow id to match the file name", async () => {
    const root = await createRoot();
    await writeWorkflow(root, "other", LINEAR);
    await expect(loadWorkflow([`${root}/workflows`], "other")).rejects.toThrow(/does not match/);
  });
});
