import { existsSync, readFileSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import YAML from "yaml";
import { inspectSkillDoc, skillDocs, skillNamePattern } from "../src/validation/conventions/index.ts";
import type { Workflow } from "../src/definition/schema.ts";
import { inspectWorkflow, parseWorkflow } from "../src/definition/inspect.ts";
import { EngineAction } from "../src/protocol/commands.ts";
import { startChecks } from "../src/validation/scenarios.ts";
import { act, createRoot, expectExecute, start } from "./fixture.ts";

const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));
const skillsRoot = path.join(repositoryRoot, ".agents", "skills");
const workflowsRoot = path.join(skillsRoot, "kora-wf", "workflows");
const templatePath = path.join(
  skillsRoot,
  "kw-orchestrate-generate",
  "templates",
  "SKILL.md",
);

const skillFile = (skill: string) => path.join(skillsRoot, skill, "SKILL.md");

const workflowName = (file: string) => path.basename(file, ".yaml");

/**
 * 仓库契约测试专用组合，不属于运行时场景：内置工作流使用保留名称，因此不套用 lintChecks，
 * 而是在 startChecks 上加 kw- 前缀与文档契约（去掉 reservedNames）。
 */
const builtinChecks = (name: string) => [
  ...startChecks({ name, skillExists: (skill) => existsSync(skillFile(skill)) }),
  skillNamePattern,
  skillDocs((skill) => (existsSync(skillFile(skill)) ? readFileSync(skillFile(skill), "utf8") : undefined)),
];

async function bundledWorkflowFiles(): Promise<string[]> {
  return (await readdir(workflowsRoot))
    .filter((file) => file.endsWith(".yaml"))
    .sort()
    .map((file) => path.join(workflowsRoot, file));
}

async function bundledWorkflows(): Promise<Workflow[]> {
  return Promise.all(
    (await bundledWorkflowFiles()).map(async (source) =>
      parseWorkflow(
        YAML.parse(await readFile(source, "utf8")),
        source,
        startChecks({ name: workflowName(source) }),
      ),
    ),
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
        "kw-orchestrate-intake",
        "kw-orchestrate-design",
        "kw-orchestrate-generate",
        "kw-orchestrate-validate",
        "kw-orchestrate-publish",
      ]),
    );
    for (const name of names) {
      if (name === "kora-wf") continue;
      expect(name, `${name} must use the kw- prefix`).toMatch(/^kw-[a-z][a-z0-9-]*$/);
    }
  });

  it("routes orchestrate through design, generation and validation", async () => {
    const create = (await bundledWorkflows()).find(
      (workflow) => workflow.id === "orchestrate",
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

  it("checks every bundled workflow and node skill with the engine rules", async () => {
    const files = await bundledWorkflowFiles();
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const inspection = inspectWorkflow(
        YAML.parse(await readFile(file, "utf8")),
        builtinChecks(workflowName(file)),
      );
      expect(inspection.diagnostics, path.basename(file)).toEqual([]);
    }
  });

  it("keeps the node skill template aligned with the contract", async () => {
    const template = await readFile(templatePath, "utf8");
    expect(
      inspectSkillDoc(template, {
        name: "kw-node-skill",
        inputs: [],
        outputs: [],
        outputPaths: [],
        branches: [],
      }),
    ).toEqual([]);
  });

  it("requires the generator to copy its bundled node skill template", async () => {
    const generator = await readFile(
      path.join(skillsRoot, "kw-orchestrate-generate", "SKILL.md"),
      "utf8",
    );
    expect(generator).toContain("复制");
    expect(generator).toContain("`templates/SKILL.md`");
    expect(generator).toContain("替换 frontmatter 和正文");

    const driver = await readFile(path.join(skillsRoot, "kora-wf", "SKILL.md"), "utf8");
    expect(driver).not.toContain("templates/SKILL.md");
  });

  it("separates user directives from kw-node-skill internal commands", async () => {
    const driver = await readFile(path.join(skillsRoot, "kora-wf", "SKILL.md"), "utf8");
    const nodeHeading = "### 节点技能内部命令";
    const nodeStart = driver.indexOf(nodeHeading);
    expect(nodeStart).toBeGreaterThanOrEqual(0);

    const userSection = driver.slice(0, nodeStart);
    expect(userSection).toContain("### 用户指令");
    expect(userSection.match(/^\| `\/kora-wf`/gm)).toHaveLength(3);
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
      path.join(skillsRoot, "kw-orchestrate-validate", "SKILL.md"),
      "utf8",
    );
    expect(validator).toContain("当前已加载的 `kora-wf` 驱动技能");
    expect(validator).toContain("不要再次执行 `/kora-wf`");
  });

  it("runs orchestrate through all five nodes", async () => {
    const source = path.join(workflowsRoot, "orchestrate.yaml");
    const root = await createRoot({
      orchestrate: await readFile(source, "utf8"),
    });

    let result = expectExecute(await start(root, "orchestrate"), "intake");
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

    let reuse = expectExecute(await start(root, "orchestrate"), "intake");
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
