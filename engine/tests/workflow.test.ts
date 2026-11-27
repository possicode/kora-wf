import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { chooseWorkflow, startRun } from "../src/core/commands.js";
import { EngineAction } from "../src/protocol.js";
import { workflowFilePath, act, envFor, start, proceed, createFixture } from "./fixture.js";

describe("workflow definition", () => {
  it("rejects workflows with more than one entry node", async () => {
    const root = await createFixture();
    await writeFile(
      workflowFilePath(root, "multiple-entries"),
      `id: multiple-entries
nodes:
  - id: first
    skill: webapp-requirements
    next: first_tail
    outputs: {}
  - id: second
    skill: webapp-requirements
    outputs: {}
  - id: first_tail
    skill: webapp-requirements
    outputs: {}
`,
      "utf8",
    );

    await expect(
      startRun(envFor(root), { workflow: "multiple-entries" }),
    ).rejects.toThrow(
      'Workflow control graph must have exactly one entry node; found "first", "second"',
    );
  });

  it("rejects next / branch declared together", async () => {
    const root = await createFixture();
    await writeFile(
      workflowFilePath(root, "both-edges"),
      `id: both-edges
nodes:
  - id: a
    skill: webapp-requirements
    next: b
    branch:
      x: b
      y: c
    outputs: {}
  - id: b
    skill: webapp-build
    outputs: {}
  - id: c
    skill: webapp-build
    outputs: {}
`,
      "utf8",
    );

    await expect(
      startRun(envFor(root), { workflow: "both-edges" }),
    ).rejects.toThrow("at most one of next / branch");
  });

  it("rejects duplicate branch targets", async () => {
    const root = await createFixture();
    await writeFile(
      workflowFilePath(root, "dup-branch"),
      `id: dup-branch
nodes:
  - id: a
    skill: webapp-requirements
    branch:
      x: b
      y: b
    outputs: {}
  - id: b
    skill: webapp-build
    outputs: {}
`,
      "utf8",
    );

    await expect(
      startRun(envFor(root), { workflow: "dup-branch" }),
    ).rejects.toThrow("branch targets must be unique");
  });

  it("rejects a control graph with a cycle", async () => {
    const root = await createFixture();
    await writeFile(
      workflowFilePath(root, "cyclic"),
      `id: cyclic
nodes:
  - id: a
    skill: webapp-requirements
    next: b
    outputs: {}
  - id: b
    skill: webapp-build
    next: a
    outputs: {}
`,
      "utf8",
    );

    await expect(
      startRun(envFor(root), { workflow: "cyclic" }),
    ).rejects.toThrow("cycle");
  });

  it("rejects a data dependency that does not dominate its consumer", async () => {
    const root = await createFixture();
    await writeFile(
      workflowFilePath(root, "bad-dominance"),
      `id: bad-dominance
nodes:
  - id: decide
    skill: webapp-solution-review
    branch:
      approved: left
      revise: right
    outputs: {}
  - id: left
    skill: webapp-build
    next: join
    outputs:
      report:
        path: report.md
        type: file
  - id: right
    skill: webapp-build
    next: join
    outputs: {}
  - id: join
    skill: webapp-verify
    inputs:
      report: \${nodes.left.outputs.report}
    outputs: {}
`,
      "utf8",
    );

    await expect(
      startRun(envFor(root), { workflow: "bad-dominance" }),
    ).rejects.toThrow("which may be skipped or run after join");
  });

  const twoNodes = (sourceOutputs: string[], consumerInputs: string[]): string[] => [
    "  - id: a",
    "    skill: webapp-requirements",
    "    next: b",
    "    outputs:",
    ...sourceOutputs,
    "  - id: b",
    "    skill: webapp-build",
    ...(consumerInputs.length > 0 ? ["    inputs:", ...consumerInputs] : []),
    "    outputs: {}",
  ];
  const reportOutput = ["      report:", "        path: report.md"];

  it.each<[string, string[], string | RegExp]>([
    [
      "an input referencing its own node",
      [
        "  - id: a",
        "    skill: webapp-requirements",
        "    inputs:",
        "      self: ${nodes.a.outputs.report}",
        "    outputs:",
        ...reportOutput,
      ],
      'Node "a" input cannot reference its own output "report"',
    ],
    [
      "an input referencing an undeclared output",
      twoNodes(reportOutput, ["      x: ${nodes.a.outputs.typo}"]),
      'Node "b" input references undeclared output "a.typo"',
    ],
    [
      "an input referencing an undeclared parameter",
      twoNodes(reportOutput, ["      x: ${params.nope}"]),
      'Node "b" input references unknown parameter "nope"',
    ],
    [
      "an unknown template expression",
      twoNodes(reportOutput, ["      x: see ${nodes.a.report}"]),
      "Unknown workflow input expression: nodes.a.report",
    ],
    [
      "an output name outside the identifier rule",
      twoNodes(["      Report:", "        path: report.md"], ["      x: ${params.known}"]),
      /pattern/,
    ],
    [
      "an output path escaping the output directory",
      twoNodes(["      report:", "        path: nested/../../report.md"], []),
      "must stay inside the node output directory",
    ],
    [
      "an absolute output path",
      twoNodes(["      report:", "        path: /tmp/report.md"], []),
      "Output path must be relative",
    ],
    [
      "a misspelled output field",
      twoNodes(["      report:", "        path: report.md", "        tpye: directory"], []),
      /Unrecognized key.*tpye/s,
    ],
    [
      "overlapping output paths",
      twoNodes(
        [
          "      docs:",
          "        path: docs/",
          "        type: directory",
          "      index:",
          "        path: ./docs/index.md",
        ],
        [],
      ),
      /outputs \\?"docs\\?" and \\?"index\\?" have overlapping paths/,
    ],
  ])("rejects %s at load time", async (_label, nodes, message) => {
    const root = await createFixture();
    await writeFile(
      workflowFilePath(root, "invalid"),
      ["id: invalid", "params:", "  known:", "    default: x", "nodes:", ...nodes, ""].join("\n"),
      "utf8",
    );

    await expect(startRun(envFor(root), { workflow: "invalid" })).rejects.toThrow(message);
    expect(existsSync(path.join(root, ".workflow"))).toBe(false);
  });

  it("parses templates the same way at load time and at runtime", async () => {
    const root = await createFixture();
    await writeFile(
      workflowFilePath(root, "spaced"),
      [
        "id: spaced",
        "params:",
        "  name:",
        "    default: alpha",
        "nodes:",
        ...twoNodes(reportOutput, [
          "      report: ${ nodes.a.outputs.report }",
          '      label: "${params.name}-${ params.name }"',
        ]),
        "",
      ].join("\n"),
      "utf8",
    );

    const first = await startRun(envFor(root), { workflow: "spaced" });
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected node a");
    const next = await act(root, first.run_id, "a", { "report.md": "# R\n" }, {
      status: "completed",
    });
    if (next.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected node b");

    const context = await readFile(next.context_path, "utf8");
    expect(context).toContain(path.join("nodes", "a", "output", "report.md"));
    expect(context).toContain("label: alpha-alpha");
  });

  it("rejects parameters that declare both default and required", async () => {
    const root = await createFixture();
    await writeFile(
      workflowFilePath(root, "invalid-param"),
      [
        "id: invalid-param",
        "params:",
        "  project:",
        "    default: alpha",
        "    required: true",
        "nodes:",
        "  - id: requirements",
        "    skill: webapp-requirements",
        "    outputs: {}",
        "",
      ].join("\n"),
      "utf8",
    );

    await expect(
      startRun(envFor(root), { workflow: "invalid-param" }),
    ).rejects.toThrow("Parameter cannot declare both default and required");
  });

  it("ignores workflow changes that only affect comments and formatting", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the requirements node");

    const workflowPath = workflowFilePath(root, "test");
    await writeFile(
      workflowPath,
      `${await readFile(workflowPath, "utf8")}\n# changed\n`,
      "utf8",
    );

    const resumed = await proceed(root, first.run_id);
    expect(resumed.action).toBe(EngineAction.EXECUTE_NODE);
    if (resumed.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the requirements node");
    expect(resumed.node_id).toBe("requirements");
  });

  it("rejects unknown workflow and node fields", async () => {
    const root = await createFixture();
    await writeFile(
      workflowFilePath(root, "unknown-workflow"),
      [
        "id: unknown-workflow",
        "unexpected: true",
        "nodes:",
        "  - id: requirements",
        "    skill: webapp-requirements",
        "    outputs: {}",
        "",
      ].join("\n"),
      "utf8",
    );
    await writeFile(
      workflowFilePath(root, "unknown-node"),
      [
        "id: unknown-node",
        "nodes:",
        "  - id: requirements",
        "    skill: webapp-requirements",
        "    input: {}",
        "    outputs: {}",
        "",
      ].join("\n"),
      "utf8",
    );

    await expect(
      startRun(envFor(root), { workflow: "unknown-workflow" }),
    ).rejects.toThrow(/Unrecognized key.*unexpected/s);
    await expect(
      startRun(envFor(root), { workflow: "unknown-node" }),
    ).rejects.toThrow(/Unrecognized key.*input/s);
  });

  it("lists workflows without validating every node skill", async () => {
    const root = await createFixture();
    await writeFile(
      workflowFilePath(root, "broken"),
      [
        "id: broken",
        "description: Broken workflow",
        "nodes:",
        "  - id: only",
        "    skill: missing-skill",
        "    outputs: {}",
        "",
      ].join("\n"),
      "utf8",
    );

    const listed = await chooseWorkflow(envFor(root));
    if (listed.action !== EngineAction.CHOOSE_WORKFLOW) throw new Error("Expected a workflow list");
    expect(listed.workflows.map((workflow) => workflow.id)).toEqual(["broken", "test"]);
    expect(listed.workflows.find((workflow) => workflow.id === "test")?.params).toEqual({
      project_dir: {
        default: "./app",
        description: "WebApp project directory",
      },
    });
    expect(listed.workflows.find((workflow) => workflow.id === "broken")?.params).toEqual({});
  });
});
