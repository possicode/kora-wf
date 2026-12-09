import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "../src/cli/main.ts";
import { createRoot, envFor, skillDoc, writeWorkflow } from "./fixture.ts";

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
      "id: valid\nnodes:\n  - id: only\n    skill: kw-valid-worker\n",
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
        "    skill: kw-broken-worker",
        "    next: missing",
        "  - id: orphan",
        "    skill: kw-broken-worker",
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
      "id: draft\nnodes:\n  - id: build\n    skill: kw-draft-builder\n",
    );

    const missing = await lint(root, workflow, "--skills", draftSkills);
    expect(missing.output).toMatchObject({
      ok: false,
      problems: [expect.objectContaining({ code: "missing_skill" })],
    });

    await mkdir(path.join(draftSkills, "kw-draft-builder"), { recursive: true });
    await writeFile(path.join(draftSkills, "kw-draft-builder", "SKILL.md"), "skill", "utf8");
    const malformed = await lint(root, workflow, "--skills", draftSkills);
    expect(malformed.output).toMatchObject({
      ok: false,
      problems: expect.arrayContaining([
        expect.objectContaining({ code: "skill_doc_frontmatter", node_id: "build" }),
      ]),
    });

    await writeFile(
      path.join(draftSkills, "kw-draft-builder", "SKILL.md"),
      skillDoc("kw-draft-builder"),
      "utf8",
    );
    const found = await lint(root, workflow, "--skills", draftSkills);
    expect(found.output).toEqual({ ok: true, workflow_id: "draft", problems: [] });
  });

  it("reports naming conventions and skips docs of installed skills", async () => {
    const root = await createRoot();
    const workflow = path.join(root, "workflows", "named.yaml");
    await writeWorkflow(
      root,
      "named",
      "id: orchestrate\nnodes:\n  - id: a\n    skill: writer\n    next: b\n  - id: b\n    skill: kw-orchestrate-installed\n",
    );
    const env = { ...envFor(root), skillExists: () => true };
    stdout = "";
    await main(["lint", workflow], env);
    expect(JSON.parse(stdout)).toMatchObject({
      ok: false,
      problems: [
        expect.objectContaining({ code: "invalid_skill_name", node_id: "a" }),
        expect.objectContaining({ code: "reserved_workflow_id" }),
      ],
    });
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
          "    skill: kw-reference-worker",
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
          "    skill: kw-unreachable-worker",
          "  - id: orphan",
          "    skill: kw-unreachable-worker",
        ].join("\n"),
        code: "unreachable_node",
      },
      {
        id: "loop",
        yaml: [
          "id: loop",
          "nodes:",
          "  - id: first",
          "    skill: kw-loop-worker",
          "    next: second",
          "  - id: second",
          "    skill: kw-loop-worker",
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
