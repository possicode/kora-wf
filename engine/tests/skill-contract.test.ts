import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import YAML from "yaml";
import type { Workflow } from "../src/definition/schema.ts";
import { parseWorkflow } from "../src/definition/source.ts";
import { EngineAction, reportStatuses } from "../src/protocol/commands.ts";
import { act, createRoot, expectExecute, start } from "./fixture.ts";

const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));
const skillsRoot = path.join(repositoryRoot, ".agents", "skills");
const workflowsRoot = path.join(skillsRoot, "kora-wf", "workflows");
const templatePath = path.join(skillsRoot, "kora-wf", "templates", "SKILL.md");
const allowedStatuses = new Set<string>(reportStatuses);

async function bundledWorkflows(): Promise<Workflow[]> {
  const files = (await readdir(workflowsRoot)).filter((file) => file.endsWith(".yaml")).sort();
  return Promise.all(
    files.map(async (file) => {
      const source = path.join(workflowsRoot, file);
      return parseWorkflow(YAML.parse(await readFile(source, "utf8")), source);
    }),
  );
}

describe("bundled workflows and node skills", () => {
  it("prefixes every non-driver skill with kw-", async () => {
    const names = (await readdir(skillsRoot, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "kora-wf",
        "kw-create-intake",
        "kw-create-design",
        "kw-create-generate",
        "kw-create-validate",
        "kw-create-publish",
      ]),
    );
    for (const name of names) {
      if (name === "kora-wf") continue;
      expect(name, `${name} must use the kw- prefix`).toMatch(/^kw-[a-z][a-z0-9-]*$/);
    }
  });

  it("routes create-workflow through design, generation and validation", async () => {
    const create = (await bundledWorkflows()).find(
      (workflow) => workflow.id === "create-workflow",
    );
    const nodes = new Map(create?.nodes.map((node) => [node.id, node]));
    expect([...nodes.keys()]).toEqual(["intake", "design", "generate", "validate", "publish"]);
    expect(Object.keys(create?.params ?? {})).toEqual(["workflow_id"]);
    expect(Object.keys(nodes.get("intake")?.inputs ?? {})).toEqual(["workflow_id"]);
    expect(Object.keys(nodes.get("design")?.inputs ?? {})).toEqual([
      "goal",
      "workflow_id",
    ]);
    expect(nodes.get("intake")?.next).toBe("design");
    expect(nodes.get("design")?.next).toBe("generate");
    expect(nodes.get("generate")?.next).toBe("validate");
    expect(nodes.get("generate")?.max_visits).toBe(3);
    expect(nodes.get("generate")?.inputs).toHaveProperty("validation");
    expect(nodes.get("generate")?.outputs.skills).toMatchObject({
      type: "directory",
      required: false,
    });
    expect(nodes.get("validate")?.branch).toEqual({
      passed: "publish",
      fix: "generate",
    });
    expect(nodes.get("publish")?.inputs).toHaveProperty("design");
    expect([...nodes.values()].every((node) => /^kw-/.test(node?.skill ?? ""))).toBe(true);
  });

  it("requires every node skill to match its I/O names and result rules", async () => {
    const workflows = await bundledWorkflows();
    expect(workflows.length).toBeGreaterThan(0);

    for (const workflow of workflows) {
      for (const node of workflow.nodes) {
        const skillPath = path.join(skillsRoot, node.skill, "SKILL.md");
        expect(existsSync(skillPath), `${node.skill} must have SKILL.md`).toBe(true);
        const skill = await readFile(skillPath, "utf8");

        expectSkillContract(skill, node.skill);
        expect(readFrontmatter(skill).name).toBe(node.skill);

        const io = markdownSection(skill, "输入与输出");
        expect(
          Array.from(io.matchAll(/^### (.+)$/gm), (match) => match[1]),
          `${node.skill} must only split I/O into 输入 and 输出`,
        ).toEqual(["输入", "输出"]);
        for (const name of [...Object.keys(node.inputs), ...Object.keys(node.outputs)]) {
          expect(io, `${node.skill} must declare "${name}"`).toContain(`\`${name}\``);
        }
        for (const output of Object.values(node.outputs)) {
          if (!/[./]/.test(output.path)) continue;
          expect(skill, `${node.skill} must not mention output path ${output.path}`).not.toContain(
            output.path,
          );
        }

        const results = markdownSection(skill, "节点结果判定");
        expect(results).toContain("`completed`");
        for (const status of declaredStatuses(results)) {
          expect(allowedStatuses.has(status), `${node.skill} declares "${status}"`).toBe(true);
        }
        for (const branch of Object.keys(node.branch ?? {})) {
          expect(results, `${node.skill} must explain branch "${branch}"`).toContain(`\`${branch}\``);
        }

        expect(skill).not.toMatch(/context\.yaml|output_directory|run\.json|ticket/);
      }
    }
  });

  it("keeps the node skill template aligned with the contract", async () => {
    const template = await readFile(templatePath, "utf8");
    expectSkillContract(template, "kw-node-skill");
    expect(readFrontmatter(template).name).toBe("kw-node-skill");
    expect(markdownSection(template, "节点结果判定")).toContain("`completed`");
  });

  it("requires the generator to copy the installed node skill template", async () => {
    const generator = await readFile(
      path.join(skillsRoot, "kw-create-generate", "SKILL.md"),
      "utf8",
    );
    expect(generator).toContain("复制");
    expect(generator).toContain("`templates/SKILL.md`");
    expect(generator).toContain("替换 frontmatter 和正文");
  });

  it("separates user directives from kw-node-skill internal commands", async () => {
    const driver = await readFile(path.join(skillsRoot, "kora-wf", "SKILL.md"), "utf8");
    const nodeHeading = "### 节点技能内部命令";
    const nodeStart = driver.indexOf(nodeHeading);
    expect(nodeStart).toBeGreaterThanOrEqual(0);

    const userSection = driver.slice(0, nodeStart);
    expect(userSection).toContain("### 用户指令");
    expect(userSection.match(/^\| `\/kora-wf`/gm)).toHaveLength(4);
    expect(userSection).not.toContain("run.mjs\" lint");

    const nodeSection = driver.slice(nodeStart);
    expect(nodeSection).toContain("| 节点技能请求 | 驱动技能执行 |");
    expect(nodeSection).toContain("`kora-wf`\n驱动技能");
    expect(nodeSection).toContain("不重新执行 `/kora-wf`");
    expect(nodeSection).toContain("`lint <workflow 路径> [--skills <技能目录>]`");
    expect(nodeSection).not.toContain("| 校验待安装或待发布的工作流 |");
    expect(nodeSection).toContain("run.mjs\" lint");
    expect(nodeSection).toContain("`lint` 只读，不创建 run");

    const validator = await readFile(
      path.join(skillsRoot, "kw-create-validate", "SKILL.md"),
      "utf8",
    );
    expect(validator).toContain("当前已加载的 `kora-wf` 驱动技能");
    expect(validator).toContain("不要再次执行 `/kora-wf`");
  });

  it("runs create-workflow through all five nodes", async () => {
    const source = path.join(workflowsRoot, "create-workflow.yaml");
    const root = await createRoot({
      "create-workflow": await readFile(source, "utf8"),
    });

    let result = expectExecute(await start(root, "create-workflow"), "intake");
    result = expectExecute(await act(root, result, { "goal.md": "goal" }), "design");
    result = expectExecute(await act(root, result, { "design.md": "design" }), "generate");
    result = expectExecute(
      await act(root, result, {
        "workflow.yaml": "id: weekly-report\n",
        "skills/kw-weekly-writer/SKILL.md": "skill",
      }),
      "validate",
    );
    result = expectExecute(
      await act(
        root,
        result,
        { "validation.md": "passed" },
        { status: "completed", branch: "passed" },
      ),
      "publish",
    );
    const completed = await act(root, result, {
      "bundle/workflow.yaml": "id: weekly-report\n",
      "bundle/skills/kw-weekly-writer/SKILL.md": "skill",
      "install-report.md": "installed",
    });

    expect(completed).toMatchObject({ action: EngineAction.RUN_SUCCEEDED });

    let reuse = expectExecute(await start(root, "create-workflow"), "intake");
    reuse = expectExecute(await act(root, reuse, { "goal.md": "reuse" }), "design");
    reuse = expectExecute(await act(root, reuse, { "design.md": "reuse" }), "generate");
    reuse = expectExecute(
      await act(root, reuse, { "workflow.yaml": "id: weekly-report\n" }),
      "validate",
    );
    reuse = expectExecute(
      await act(
        root,
        reuse,
        { "validation.md": "passed" },
        { status: "completed", branch: "passed" },
      ),
      "publish",
    );
    const allReuse = await act(root, reuse, {
      "bundle/workflow.yaml": "id: weekly-report\n",
      "install-report.md": "installed",
    });
    expect(allReuse).toMatchObject({ action: EngineAction.RUN_SUCCEEDED });
  });
});

function expectSkillContract(skill: string, skillName: string): void {
  expect(skill, `${skillName} must have I/O section`).toMatch(/^## 输入与输出$/m);
  expect(skill, `${skillName} must split inputs and outputs`).toContain("### 输入");
  expect(skill, `${skillName} must split inputs and outputs`).toContain("### 输出");
  expect(skill, `${skillName} must have result rules`).toMatch(/^## 节点结果判定$/m);
}

function markdownSection(markdown: string, heading: string): string {
  const marker = `## ${heading}\n`;
  const start = markdown.indexOf(marker);
  expect(start, `Missing section "## ${heading}"`).toBeGreaterThanOrEqual(0);
  const contentStart = start + marker.length;
  const nextSection = markdown.indexOf("\n## ", contentStart);
  return markdown.slice(contentStart, nextSection === -1 ? markdown.length : nextSection);
}

function readFrontmatter(markdown: string): Record<string, unknown> {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(markdown);
  expect(match, "Skill must have YAML frontmatter").not.toBeNull();
  return YAML.parse(match?.[1] ?? "") as Record<string, unknown>;
}

function declaredStatuses(markdown: string): string[] {
  return Array.from(markdown.matchAll(/^-\s+`([a-z_]+)`\s*[：:]/gm), (match) => match[1] ?? "");
}
