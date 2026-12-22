import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Command } from "commander";
import { afterEach, describe, expect, it, vi } from "vitest";
import { registerLintCommand } from "../src/commands/lint.ts";
import { lintDefinition } from "../src/lint/definition.ts";

const temporaryRoots: string[] = [];
const originalCwd = process.cwd();
let stdout = "";

afterEach(async () => {
  process.chdir(originalCwd);
  process.exitCode = undefined;
  vi.restoreAllMocks();
  await Promise.all(
    temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

async function createRoot(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "workflow-lint-"));
  temporaryRoots.push(root);
  await mkdir(path.join(root, "workflows"), { recursive: true });
  return root;
}

async function writeWorkflow(root: string, name: string, yaml: string): Promise<string> {
  const file = path.join(root, "workflows", `${name}.yaml`);
  await writeFile(file, yaml, "utf8");
  return file;
}

/** 在 root 下的相对目录写入 <skill>/SKILL.md。 */
async function writeSkills(
  root: string,
  relative: string,
  docs: Record<string, string>,
): Promise<string> {
  const skillsRoot = path.join(root, relative);
  for (const [skill, content] of Object.entries(docs)) {
    const skillRoot = path.join(skillsRoot, skill);
    await mkdir(skillRoot, { recursive: true });
    await writeFile(path.join(skillRoot, "SKILL.md"), content, "utf8");
  }
  return skillsRoot;
}

async function runCli(...args: string[]) {
  stdout = "";
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    stdout += String(chunk);
    return true;
  });
  vi.spyOn(process.stderr, "write").mockReturnValue(true);
  process.exitCode = undefined;

  const program = new Command();
  registerLintCommand(program);
  await program.parseAsync(["node", "kora-wf", "lint", ...args]);

  return { code: process.exitCode ?? 0, stdout };
}

function node(skill: string): string {
  return `nodes:\n  - id: only\n    skill: ${skill}\n`;
}

/** 满足节点技能文档契约的最小 SKILL.md（节点无输入输出、无分支）。 */
function skillDoc(name: string, externals: readonly string[] = []): string {
  return [
    "---",
    `name: ${name}`,
    "description: test skill",
    "---",
    "",
    "## 输入与输出",
    "",
    "### 输入",
    "",
    "### 输出",
    "",
    ...externals.map((external) => `- \`${external}\`：外部技能。`),
    "",
    "## 节点结果判定",
    "",
    "- `completed`：完成。",
    "",
  ].join("\n");
}

describe("lintDefinition", () => {
  it("validates a workflow without writing anything", async () => {
    const root = await createRoot();
    await writeSkills(root, path.join(".agents", "skills"), {
      "kw-valid-worker": skillDoc("kw-valid-worker"),
    });
    const workflow = await writeWorkflow(root, "valid", `id: valid\n${node("kw-valid-worker")}`);

    const result = await lintDefinition({ workflowPath: workflow, targetRoot: root });

    expect(result).toMatchObject({
      status: "succeeded",
      workflow,
      workflow_id: "valid",
      target: root,
      skills: null,
      problems: [],
    });
    expect(existsSync(path.join(root, ".workflow"))).toBe(false);
  });

  it("reports graph, reference and syntax problems", async () => {
    const root = await createRoot();
    const broken = await writeWorkflow(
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
    const syntax = await writeWorkflow(root, "syntax", "id: [");

    const graph = await lintDefinition({ workflowPath: broken, targetRoot: root });
    expect(graph).toMatchObject({
      status: "failed",
      workflow_id: null,
      problems: [expect.objectContaining({ code: "unknown_target", severity: "error" })],
    });

    const structure = await lintDefinition({ workflowPath: syntax, targetRoot: root });
    expect(structure.problems).toContainEqual(
      expect.objectContaining({ code: "invalid_structure" }),
    );
  });

  it("checks draft skills and their document contract before the installed ones", async () => {
    const root = await createRoot();
    const workflow = await writeWorkflow(
      root,
      "draft",
      `id: draft\nnodes:\n  - id: build\n    skill: kw-draft-builder\n`,
    );
    const drafts = path.join(root, "draft-skills");

    const missing = await lintDefinition({
      workflowPath: workflow,
      skillsDir: drafts,
      targetRoot: root,
    });
    expect(missing.skills).toBe(drafts);
    expect(missing.problems).toContainEqual(
      expect.objectContaining({ code: "missing_skill" }),
    );

    await writeSkills(root, "draft-skills", { "kw-draft-builder": "skill" });
    const malformed = await lintDefinition({
      workflowPath: workflow,
      skillsDir: drafts,
      targetRoot: root,
    });
    expect(malformed.problems).toContainEqual(
      expect.objectContaining({ code: "skill_doc_frontmatter", node_id: "build" }),
    );

    await writeSkills(root, "draft-skills", {
      "kw-draft-builder": skillDoc("kw-draft-builder"),
    });
    const found = await lintDefinition({
      workflowPath: workflow,
      skillsDir: drafts,
      targetRoot: root,
    });
    expect(found).toMatchObject({ status: "succeeded", workflow_id: "draft", problems: [] });
  });

  it("accepts skills already installed under the target", async () => {
    const root = await createRoot();
    await writeSkills(root, path.join(".agents", "skills"), {
      "kw-installed-worker": "not checked for the contract",
    });
    const workflow = await writeWorkflow(
      root,
      "installed",
      `id: installed\n${node("kw-installed-worker")}`,
    );

    const result = await lintDefinition({ workflowPath: workflow, targetRoot: root });

    expect(result).toMatchObject({ status: "succeeded", problems: [] });
  });

  it("reports naming conventions and reserved ids", async () => {
    const root = await createRoot();
    const workflow = await writeWorkflow(
      root,
      "named",
      [
        "id: orchestrate",
        "nodes:",
        "  - id: a",
        "    skill: writer",
        "    next: b",
        "  - id: b",
        "    skill: kw-orchestrate-installed",
      ].join("\n"),
    );
    await writeSkills(root, path.join(".agents", "skills"), {
      "kw-orchestrate-installed": skillDoc("kw-orchestrate-installed"),
    });

    const result = await lintDefinition({ workflowPath: workflow, targetRoot: root });

    expect(result.problems).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "invalid_skill_name", node_id: "a" }),
        expect.objectContaining({ code: "reserved_workflow_id" }),
      ]),
    );
  });

  it("checks external skills in the target without applying the node doc contract", async () => {
    const root = await createRoot();
    await writeSkills(root, path.join(".agents", "skills"), {
      "kw-valid-worker": skillDoc("kw-valid-worker", ["antv-g2-chart"]),
    });
    const workflow = await writeWorkflow(
      root,
      "valid",
      `id: valid\nnodes:\n  - id: only\n    skill: kw-valid-worker\n    skill_dependencies: [antv-g2-chart]\n`,
    );

    const missing = await lintDefinition({ workflowPath: workflow, targetRoot: root });
    expect(missing.problems).toContainEqual(
      expect.objectContaining({ code: "missing_external_skill", node_id: "only" }),
    );

    await writeSkills(root, path.join(".agents", "skills"), {
      "antv-g2-chart": "external skill body without node contract",
    });
    const found = await lintDefinition({ workflowPath: workflow, targetRoot: root });
    expect(found).toMatchObject({ status: "succeeded", problems: [] });
  });

  it("reports an adapter skill that does not reference its external skills", async () => {
    const root = await createRoot();
    const drafts = await writeSkills(root, "draft-skills", {
      "kw-valid-worker": skillDoc("kw-valid-worker"),
    });
    await writeSkills(root, path.join(".agents", "skills"), {
      "antv-g2-chart": "external skill body",
    });
    const workflow = await writeWorkflow(
      root,
      "valid",
      `id: valid\nnodes:\n  - id: only\n    skill: kw-valid-worker\n    skill_dependencies: [antv-g2-chart]\n`,
    );

    const result = await lintDefinition({
      workflowPath: workflow,
      skillsDir: drafts,
      targetRoot: root,
    });
    expect(result.problems).toContainEqual(
      expect.objectContaining({ code: "skill_doc_missing_external", node_id: "only" }),
    );
  });

  it("keeps diagnostic codes stable", async () => {
    const root = await createRoot();
    const cases = [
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

    for (const item of cases) {
      const workflow = await writeWorkflow(root, item.id, item.yaml);
      const result = await lintDefinition({ workflowPath: workflow, targetRoot: root });
      expect(result.problems).toContainEqual(
        expect.objectContaining({ code: item.code, severity: "error" }),
      );
    }
  });

  it("reports an unreadable workflow file", async () => {
    const root = await createRoot();
    const ghost = path.join(root, "workflows", "ghost.yaml");

    const result = await lintDefinition({ workflowPath: ghost, targetRoot: root });

    expect(result).toMatchObject({
      status: "failed",
      workflow: ghost,
      workflow_id: null,
      problems: [expect.objectContaining({ code: "workflow_unreadable", path: ghost })],
    });
  });

  it("does not read skills outside the skills directory", async () => {
    const root = await createRoot();
    await writeSkills(root, "outside", { "kw-escaped": skillDoc("kw-escaped") });
    const workflow = await writeWorkflow(root, "escape", `id: escape\n${node("../outside/kw-escaped")}`);

    const result = await lintDefinition({
      workflowPath: workflow,
      skillsDir: path.join(root, "draft-skills"),
      targetRoot: root,
    });

    expect(result.problems).toContainEqual(
      expect.objectContaining({ code: "missing_skill", node_id: "only" }),
    );
  });
});

describe("lint command", () => {
  it("reports the result and exit code as json", async () => {
    const root = await createRoot();
    await writeSkills(root, path.join(".agents", "skills"), {
      "kw-valid-worker": skillDoc("kw-valid-worker"),
    });
    const workflow = await writeWorkflow(root, "valid", `id: valid\n${node("kw-valid-worker")}`);

    const { code, stdout: output } = await runCli(workflow, "--target", root, "--json");

    expect(code).toBe(0);
    expect(JSON.parse(output)).toMatchObject({
      status: "succeeded",
      workflow,
      workflow_id: "valid",
      target: root,
      problems: [],
    });
  });

  it("defaults the installed skills root to the current directory", async () => {
    const root = await createRoot();
    await writeSkills(root, path.join(".agents", "skills"), { "kw-valid-worker": "skill" });
    const workflow = await writeWorkflow(root, "valid", `id: valid\n${node("kw-valid-worker")}`);
    process.chdir(root);

    const { code, stdout: output } = await runCli(workflow, "--json");

    expect(code).toBe(0);
    expect(JSON.parse(output)).toMatchObject({ status: "succeeded", problems: [] });
  });

  it("exits 1 and lists problems in plain text", async () => {
    const root = await createRoot();
    const workflow = await writeWorkflow(root, "ghost", `id: ghost\n${node("kw-missing-worker")}`);

    const { code, stdout: output } = await runCli(workflow, "--target", root);

    expect(code).toBe(1);
    expect(output).toContain("工作流无效");
    expect(output).toContain("✖ [missing_skill] node only");
  });
});
