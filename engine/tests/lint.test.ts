import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "../src/cli/main.ts";
import { createRoot, envFor, writeWorkflow } from "./fixture.ts";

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

async function lint(root: string, ...args: string[]) {
  stdout = "";
  const code = await main(["lint", ...args], envFor(root));
  return { code, output: JSON.parse(stdout) as Record<string, unknown> };
}

describe("workflow lint", () => {
  it("validates a workflow without creating run data", async () => {
    const root = await createRoot();
    const workflow = path.join(root, "workflows", "valid.yaml");
    await writeWorkflow(
      root,
      "valid",
      "id: valid\nnodes:\n  - id: only\n    skill: worker\n",
    );

    const result = await lint(root, workflow);

    expect(result).toEqual({
      code: 0,
      output: {
        ok: true,
        workflow_id: "valid",
        problems: [],
      },
    });
    expect(existsSync(envFor(root).dataDir)).toBe(false);
  });

  it("reports graph, reference and syntax diagnostics", async () => {
    const root = await createRoot();
    const broken = path.join(root, "workflows", "broken.yaml");
    await writeWorkflow(
      root,
      "broken",
      [
        "id: broken",
        "nodes:",
        "  - id: first",
        "    skill: worker",
        "    next: missing",
        "  - id: orphan",
        "    skill: worker",
      ].join("\n"),
    );
    await writeFile(path.join(root, "workflows", "syntax.yaml"), "id: [", "utf8");

    const graph = await lint(root, broken);
    expect(graph.output).toMatchObject({
      ok: false,
      workflow_id: null,
      problems: [
        expect.objectContaining({ code: "unknown_target", severity: "error" }),
      ],
    });

    const syntax = await lint(root, path.join(root, "workflows", "syntax.yaml"));
    expect(syntax.output).toMatchObject({
      ok: false,
      problems: [expect.objectContaining({ code: "invalid_structure" })],
    });
  });

  it("checks draft skills before falling back to the host", async () => {
    const root = await createRoot();
    const workflow = path.join(root, "workflows", "draft.yaml");
    const draftSkills = path.join(root, "draft-skills");
    await writeWorkflow(
      root,
      "draft",
      "id: draft\nnodes:\n  - id: build\n    skill: draft-builder\n",
    );

    const missing = await lint(root, workflow, "--skills", draftSkills);
    expect(missing.output).toMatchObject({
      ok: false,
      problems: [expect.objectContaining({ code: "missing_skill" })],
    });

    await mkdir(path.join(draftSkills, "draft-builder"), { recursive: true });
    await writeFile(path.join(draftSkills, "draft-builder", "SKILL.md"), "skill", "utf8");
    const found = await lint(root, workflow, "--skills", draftSkills);
    expect(found.output).toEqual({ ok: true, workflow_id: "draft", problems: [] });
  });

  it("returns stable diagnostic codes for lint failures", async () => {
    const root = await createRoot();
    const workflows = [
      {
        id: "reference",
        yaml: [
          "id: reference",
          "nodes:",
          "  - id: only",
          "    skill: worker",
          "    inputs:",
          "      value: ${params.ghost}",
        ].join("\n"),
        code: "unknown_param",
      },
      {
        id: "unreachable",
        yaml: [
          "id: unreachable",
          "nodes:",
          "  - id: first",
          "    skill: worker",
          "  - id: orphan",
          "    skill: worker",
        ].join("\n"),
        code: "unreachable_node",
      },
      {
        id: "loop",
        yaml: [
          "id: loop",
          "nodes:",
          "  - id: first",
          "    skill: worker",
          "    next: second",
          "  - id: second",
          "    skill: worker",
          "    next: first",
        ].join("\n"),
        code: "unreachable_end",
      },
    ];

    for (const item of workflows) {
      await writeWorkflow(root, item.id, item.yaml);
      const result = await lint(root, path.join(root, "workflows", `${item.id}.yaml`));
      expect(result.output).toMatchObject({
        ok: false,
        problems: expect.arrayContaining([
          expect.objectContaining({ code: item.code, severity: "error" }),
        ]),
      });
    }
  });

  it("returns a readable problem for a missing workflow file", async () => {
    const root = await createRoot();
    const result = await lint(root, path.join(root, "workflows", "ghost.yaml"));
    expect(result.output).toMatchObject({
      ok: false,
      workflow_id: null,
      problems: [expect.objectContaining({ code: "workflow_unreadable" })],
    });
  });
});
