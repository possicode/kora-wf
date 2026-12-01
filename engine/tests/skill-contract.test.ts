import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import YAML from "yaml";
import type { Workflow } from "../src/definition/schema.js";
import { parseWorkflow } from "../src/definition/source.js";
import { reportStatuses } from "../src/protocol/commands.js";

const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));
const skillsRoot = path.join(repositoryRoot, ".agents", "skills");
const workflowsRoot = path.join(skillsRoot, "kora-wf", "workflows");
const templatePath = path.join(repositoryRoot, "templates", "node-skill-template", "SKILL.md");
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
  it("routes the frontend-only webapp through a build and verification rework loop", async () => {
    const webapp = (await bundledWorkflows()).find((workflow) => workflow.id === "webapp");
    const nodes = new Map(webapp?.nodes.map((node) => [node.id, node]));
    expect([...nodes.keys()]).toEqual(["requirements", "solution", "build", "verify"]);
    expect(nodes.get("requirements")?.next).toBe("solution");
    expect(nodes.get("solution")?.next).toBe("build");
    expect(nodes.get("build")?.next).toBe("verify");
    expect(nodes.get("build")?.max_visits).toBe(5);
    expect(nodes.get("verify")?.branch).toEqual({ passed: "$end", rework: "build" });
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
