import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import YAML from "yaml";
import { nodeReportStatuses } from "../src/protocol.js";
import { validateWorkflowGraph } from "../src/workflow/graph.js";
import { workflowSchema } from "../src/workflow/schema.js";

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const skillsRoot = path.join(repositoryRoot, ".agents", "skills");
const workflowsRoot = path.join(skillsRoot, "kora-wf", "workflows");
const templatePath = path.join(
  repositoryRoot,
  "templates",
  "node-skill-template",
  "SKILL.md",
);
const allowedStatuses = new Set<string>(nodeReportStatuses);

describe("workflow node skill contract", () => {
  it("routes the webapp through backend before frontend when backend is needed", async () => {
    const workflow = workflowSchema.parse(
      YAML.parse(
        await readFile(path.join(workflowsRoot, "webapp.yaml"), "utf8"),
      ),
    );
    validateWorkflowGraph(workflow);

    const nodes = new Map(workflow.nodes.map((node) => [node.id, node]));
    expect(nodes.get("webapp-solution-review")?.branch).toEqual({
      frontend: "webapp-frontend-implementation",
      backend: "webapp-backend-implementation",
    });
    expect(nodes.get("webapp-backend-implementation")?.next).toBe(
      "webapp-frontend-implementation",
    );
    expect(nodes.get("webapp-frontend-implementation")?.next).toBe(
      "webapp-verify",
    );
    expect(nodes.has("build")).toBe(false);
  });

  it("requires every workflow node skill to declare its I/O and result rules", async () => {
    const workflowFiles = (await readdir(workflowsRoot))
      .filter((fileName) => fileName.endsWith(".yaml"))
      .sort();
    expect(workflowFiles.length).toBeGreaterThan(0);

    for (const fileName of workflowFiles) {
      const workflowPath = path.join(workflowsRoot, fileName);
      const workflow = workflowSchema.parse(
        YAML.parse(await readFile(workflowPath, "utf8")),
      );

      for (const node of workflow.nodes) {
        expect(node.id, `node "${node.id}" must share its skill name`).toBe(
          node.skill,
        );
        const skillPath = path.join(skillsRoot, node.skill, "SKILL.md");
        expect(existsSync(skillPath), `${node.skill} must have SKILL.md`).toBe(true);

        const skill = await readFile(skillPath, "utf8");
        expectSkillContract(skill, node.skill);
        expect(readFrontmatter(skill).name).toBe(node.skill);

        const ioSection = markdownSection(skill, "输入与输出");
        for (const inputName of Object.keys(node.inputs)) {
          expect(
            ioSection,
            `${node.skill} must declare input "${inputName}"`,
          ).toContain(`\`${inputName}\``);
        }
        for (const outputName of Object.keys(node.outputs)) {
          expect(
            ioSection,
            `${node.skill} must declare output "${outputName}"`,
          ).toContain(`\`${outputName}\``);
        }

        const resultSection = markdownSection(skill, "节点结果判定");
        expect(resultSection).toContain("`completed`");
        for (const status of declaredStatuses(resultSection)) {
          expect(
            allowedStatuses.has(status),
            `${node.skill} declares unsupported status "${status}"`,
          ).toBe(true);
        }

        expect(skill).not.toMatch(/context\.yaml|output_directory|run\.json/);
      }
    }
  });

  it("keeps the node skill template aligned with the contract", async () => {
    const template = await readFile(templatePath, "utf8");
    expectSkillContract(template, "node-skill-template");
    expect(readFrontmatter(template).name).toBe("node-skill-template");
    expect(markdownSection(template, "节点结果判定")).toContain("`completed`");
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
  return markdown.slice(
    contentStart,
    nextSection === -1 ? markdown.length : nextSection,
  );
}

function readFrontmatter(markdown: string): Record<string, unknown> {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(markdown);
  expect(match, "Skill must have YAML frontmatter").not.toBeNull();
  return YAML.parse(match?.[1] ?? "") as Record<string, unknown>;
}

function declaredStatuses(markdown: string): string[] {
  return Array.from(
    markdown.matchAll(/^\s*-\s+`([a-z_]+)`\s*[：:]/gm),
    (match) => match[1] ?? "",
  );
}
