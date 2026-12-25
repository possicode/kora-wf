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
import { act, answer, createRoot, expectExecute, expectRequest, start } from "./fixture.ts";

const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));
const skillsRoot = path.join(repositoryRoot, ".agents", "skills");
const workflowsRoot = path.join(skillsRoot, "kora-wf", "assets", "workflows");
const templatePath = path.join(
  skillsRoot,
  "kw-orchestrate-generate",
  "assets",
  "node-skill-template.md",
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
  it("prefixes every non-driver node skill with kw-", async () => {
    const names = (await readdir(skillsRoot, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "kora-wf",
        "kw-orchestrate-intake",
        "kw-orchestrate-review",
        "kw-orchestrate-analyze",
        "kw-orchestrate-design",
        "kw-orchestrate-generate",
        "kw-orchestrate-validate",
        "kw-orchestrate-install",
        "kw-orchestrate-debug",
      ]),
    );
    expect(names).not.toContain("kw-orchestrate-publish");
    for (const name of names) {
      if (name === "kora-wf") continue;
      expect(name, `${name} must use the kw- prefix`).toMatch(/^kw-[a-z][a-z0-9-]*$/);
    }
  });

  it("routes orchestrate through review, optional source analysis, design, generation, validation, install and debug", async () => {
    const create = (await bundledWorkflows()).find(
      (workflow) => workflow.id === "orchestrate",
    );
    const nodes = new Map(create?.nodes.map((node) => [node.id, node]));
    expect([...nodes.keys()]).toEqual([
      "intake",
      "review",
      "analyze",
      "design",
      "generate",
      "validate",
      "install",
      "debug",
    ]);
    expect(Object.keys(create?.params ?? {})).toEqual(["workflow_id"]);
    expect(Object.keys(nodes.get("intake")?.inputs ?? {})).toEqual([
      "workflow_id",
      "previous_goal",
      "goal_review",
      "source_analysis",
      "debug_report",
    ]);
    expect(nodes.get("intake")?.next).toBe("review");
    expect(nodes.get("intake")?.max_visits).toBe(10);
    expect(nodes.get("review")?.branch).toEqual({
      gaps: "intake",
      direct: "design",
      source: "analyze",
    });
    expect(nodes.get("analyze")?.branch).toEqual({ fit: "design", gaps: "intake" });
    expect(nodes.get("analyze")?.max_visits).toBe(10);
    expect(Object.keys(nodes.get("analyze")?.inputs ?? {})).toEqual([
      "goal",
      "previous_source_analysis",
    ]);
    expect(nodes.get("analyze")?.outputs.source_analysis).toMatchObject({ type: "directory" });
    expect(Object.keys(nodes.get("design")?.inputs ?? {})).toEqual([
      "goal",
      "goal_review",
      "source_analysis",
      "workflow_id",
      "previous_design",
      "debug_report",
      "current_workflow",
      "current_skills",
    ]);
    expect(nodes.get("design")?.next).toBe("generate");
    expect(nodes.get("design")?.max_visits).toBe(10);
    expect(nodes.get("generate")?.next).toBe("validate");
    expect(nodes.get("generate")?.max_visits).toBe(12);
    expect(nodes.get("generate")?.inputs).toHaveProperty("source_analysis");
    expect(nodes.get("generate")?.inputs).toHaveProperty("validation");
    expect(nodes.get("generate")?.inputs).toHaveProperty("debug_report");
    expect(nodes.get("generate")?.inputs).toHaveProperty("previous_workflow");
    expect(nodes.get("generate")?.inputs).toHaveProperty("previous_skills");
    expect(nodes.get("generate")?.outputs.skills).toMatchObject({
      type: "directory",
      required: false,
    });
    expect(nodes.get("validate")?.branch).toEqual({
      passed: "install",
      fix: "generate",
    });
    expect(Object.keys(nodes.get("validate")?.inputs ?? {})).toEqual([
      "design",
      "source_analysis",
      "workflow",
      "skills",
      "previous_validation",
    ]);
    expect(nodes.get("install")?.next).toBe("debug");
    expect(Object.keys(nodes.get("install")?.inputs ?? {})).toEqual([
      "workflow",
      "skills",
      "validation",
    ]);
    expect(Object.keys(nodes.get("install")?.outputs ?? {})).toEqual([
      "bundle",
      "install_report",
    ]);
    expect(nodes.get("debug")?.branch).toEqual({
      passed: "$end",
      issues: "design",
      requirements: "intake",
    });
    expect(nodes.get("debug")?.max_visits).toBe(10);
    expect(Object.keys(nodes.get("debug")?.inputs ?? {})).toEqual([
      "workflow",
      "install_report",
      "goal",
      "design",
      "source_analysis",
      "previous_debug_report",
    ]);
    expect(nodes.get("debug")?.outputs).toHaveProperty("debug_report");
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

  it("keeps bundled node skills within the template size and step budgets", async () => {
    const skills = (await readdir(skillsRoot, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && entry.name.startsWith("kw-orchestrate-"))
      .map((entry) => entry.name);

    for (const skill of skills) {
      const text = await readFile(skillFile(skill), "utf8");
      const nonEmptyLines = text.split(/\r?\n/).filter((line) => line.trim() !== "").length;
      const requirements = /^## 执行要求\n([\s\S]*?)(?=\n## )/m.exec(text)?.[1] ?? "";
      const steps = requirements.match(/^\d+\./gm)?.length ?? 0;
      expect(nonEmptyLines, `${skill} non-empty lines`).toBeLessThanOrEqual(40);
      expect(steps, `${skill} execution requirements`).toBeGreaterThanOrEqual(3);
      expect(steps, `${skill} execution requirements`).toBeLessThanOrEqual(10);
    }
  });

  it("keeps source materials user-initiated and form-agnostic", async () => {
    const intake = await readFile(skillFile("kw-orchestrate-intake"), "utf8");
    const review = await readFile(skillFile("kw-orchestrate-review"), "utf8");
    const analyze = await readFile(skillFile("kw-orchestrate-analyze"), "utf8");

    expect(intake).toContain("不主动询问是否需要来源材料");
    expect(intake).toContain("链接");
    expect(review).toContain("任意形式的来源材料");
    expect(analyze).toContain("链接");
    expect(analyze).toContain("无法访问或取得内容时失败");
  });

  it("requires the generator to copy its bundled node skill template", async () => {
    const generator = await readFile(
      path.join(skillsRoot, "kw-orchestrate-generate", "SKILL.md"),
      "utf8",
    );
    expect(generator).toContain("复制");
    expect(generator).toContain("`assets/node-skill-template.md`");
    expect(generator).toContain("替换 frontmatter 和正文");

    const driver = await readFile(path.join(skillsRoot, "kora-wf", "SKILL.md"), "utf8");
    expect(driver).not.toContain("node-skill-template.md");
  });

  it("keeps SKILL.md only at the top of each skill directory", async () => {
    /** 子目录里的 SKILL.md 可能被宿主递归扫描误识别为独立技能。 */
    const nested = (await readdir(skillsRoot, { recursive: true }))
      .map((entry) => entry.split(path.sep))
      .filter((parts) => parts.at(-1) === "SKILL.md" && parts.length > 2);
    expect(nested).toEqual([]);
  });

  it("keeps lint out of the driver skill and assigns it to node skills", async () => {
    const driver = await readFile(path.join(skillsRoot, "kora-wf", "SKILL.md"), "utf8");
    expect(driver).toContain("### 用户指令");
    expect(driver.match(/^\| `\/kora-wf`/gm)).toHaveLength(3);
    expect(driver).not.toContain("### 节点技能内部命令");
    expect(driver).not.toContain("| 节点技能请求 | 驱动技能执行 |");
    expect(driver).not.toContain("run.mjs\" lint");
    expect(driver).not.toContain("kora-wf lint");

    const validator = await readFile(
      path.join(skillsRoot, "kw-orchestrate-validate", "SKILL.md"),
      "utf8",
    );
    expect(validator).toContain("kora-wf lint");
    expect(validator).not.toContain("再次执行 `/kora-wf`");
    expect(validator).not.toContain("转交驱动技能执行");
    expect(validator).toContain("`--target`");
  });

  it("runs orchestrate through review, install and the debug loop", async () => {
    const source = path.join(workflowsRoot, "orchestrate.yaml");
    const root = await createRoot({
      orchestrate: await readFile(source, "utf8"),
    });

    let result = expectExecute(await start(root, "orchestrate"), "intake");
    result = expectExecute(await act(root, result, { "goal.md": "draft" }), "review");
    result = expectExecute(
      await act(
        root,
        result,
        { "goal-review.md": "gaps" },
        { status: "completed", branch: "gaps" },
      ),
      "intake",
    );
    const reentry = YAML.parse(await readFile(result.context_path, "utf8")) as {
      inputs: Record<string, unknown>;
    };
    expect(reentry.inputs.previous_goal).toEqual(expect.stringMatching(/goal\.md$/));
    expect(reentry.inputs.goal_review).toEqual(expect.stringMatching(/goal-review\.md$/));
    result = expectExecute(await act(root, result, { "goal.md": "goal" }), "review");
    result = expectExecute(
      await act(
        root,
        result,
        { "goal-review.md": "direct" },
        { status: "completed", branch: "direct" },
      ),
      "design",
    );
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
      "install",
    );
    result = expectExecute(
      await act(root, result, {
        "bundle.zip": "bundle",
        "install-report.md": "installed",
      }),
      "debug",
    );
    const waiting = expectRequest(
      await act(
        root,
        result,
        { "debug-report.md": "draft" },
        { status: "waiting", question: "请试运行并反馈" },
      ),
      "debug",
    );
    result = expectExecute(await answer(root, waiting, "留白太多"), "debug");
    result = expectExecute(
      await act(
        root,
        result,
        { "debug-report.md": "issues" },
        { status: "completed", branch: "issues" },
      ),
      "design",
    );
    const debugReentry = YAML.parse(await readFile(result.context_path, "utf8")) as {
      inputs: Record<string, unknown>;
    };
    expect(debugReentry.inputs.previous_design).toEqual(expect.stringMatching(/design\.md$/));
    expect(debugReentry.inputs.debug_report).toEqual(expect.stringMatching(/debug-report\.md$/));
    expect(debugReentry.inputs.current_workflow).toEqual(expect.stringMatching(/workflow\.yaml$/));
    expect(debugReentry.inputs.current_skills).toEqual(expect.stringMatching(/skills$/));

    result = expectExecute(await act(root, result, { "design.md": "design v2" }), "generate");
    result = expectExecute(
      await act(root, result, {
        "workflow.yaml": "id: weekly-report\n",
        "skills/kw-weekly-writer/SKILL.md": "skill v2",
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
      "install",
    );
    result = expectExecute(
      await act(root, result, {
        "bundle.zip": "bundle v2",
        "install-report.md": "reinstalled",
      }),
      "debug",
    );
    const completed = await act(
      root,
      result,
      { "debug-report.md": "passed" },
      { status: "completed", branch: "passed" },
    );

    expect(completed).toMatchObject({ action: EngineAction.RUN_SUCCEEDED });

    let kept = expectExecute(await start(root, "orchestrate"), "intake");
    kept = expectExecute(await act(root, kept, { "goal.md": "keep" }), "review");
    kept = expectExecute(
      await act(
        root,
        kept,
        { "goal-review.md": "direct" },
        { status: "completed", branch: "direct" },
      ),
      "design",
    );
    kept = expectExecute(await act(root, kept, { "design.md": "keep" }), "generate");
    kept = expectExecute(
      await act(root, kept, { "workflow.yaml": "id: weekly-report\n" }),
      "validate",
    );
    kept = expectExecute(
      await act(
        root,
        kept,
        { "validation.md": "passed" },
        { status: "completed", branch: "passed" },
      ),
      "install",
    );
    kept = expectExecute(
      await act(root, kept, {
        "bundle.zip": "bundle",
        "install-report.md": "installed",
      }),
      "debug",
    );
    const noSkillChange = await act(
      root,
      kept,
      { "debug-report.md": "passed" },
      { status: "completed", branch: "passed" },
    );
    expect(noSkillChange).toMatchObject({ action: EngineAction.RUN_SUCCEEDED });
  });

  it("routes requirement-level debug issues back to intake with the debug report", async () => {
    const source = path.join(workflowsRoot, "orchestrate.yaml");
    const root = await createRoot({
      orchestrate: await readFile(source, "utf8"),
    });

    let result = expectExecute(await start(root, "orchestrate"), "intake");
    result = expectExecute(await act(root, result, { "goal.md": "goal" }), "review");
    result = expectExecute(
      await act(
        root,
        result,
        { "goal-review.md": "direct" },
        { status: "completed", branch: "direct" },
      ),
      "design",
    );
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
      "install",
    );
    result = expectExecute(
      await act(root, result, {
        "bundle.zip": "bundle",
        "install-report.md": "installed",
      }),
      "debug",
    );
    result = expectExecute(
      await act(
        root,
        result,
        { "debug-report.md": "requirements" },
        { status: "completed", branch: "requirements" },
      ),
      "intake",
    );
    const reentry = YAML.parse(await readFile(result.context_path, "utf8")) as {
      inputs: Record<string, unknown>;
    };
    expect(reentry.inputs.previous_goal).toEqual(expect.stringMatching(/goal\.md$/));
    expect(reentry.inputs.debug_report).toEqual(expect.stringMatching(/debug-report\.md$/));
  });

  it("routes a provided source through analysis before design", async () => {
    const source = path.join(workflowsRoot, "orchestrate.yaml");
    const root = await createRoot({
      orchestrate: await readFile(source, "utf8"),
    });

    let result = expectExecute(await start(root, "orchestrate"), "intake");
    result = expectExecute(await act(root, result, { "goal.md": "goal with source" }), "review");
    result = expectExecute(
      await act(
        root,
        result,
        { "goal-review.md": "source" },
        { status: "completed", branch: "source" },
      ),
      "analyze",
    );
    result = expectExecute(
      await act(
        root,
        result,
        {
          "source-analysis/analysis.md": "capability inventory",
          "source-analysis/sources/chart/SKILL.md": "# chart",
        },
        { status: "completed", branch: "fit" },
      ),
      "design",
    );
    const context = YAML.parse(await readFile(result.context_path, "utf8")) as {
      inputs: Record<string, unknown>;
    };
    expect(context.inputs.source_analysis).toEqual(
      expect.stringMatching(/source-analysis$/),
    );
  });

  it("returns source conflicts from analysis to intake", async () => {
    const source = path.join(workflowsRoot, "orchestrate.yaml");
    const root = await createRoot({
      orchestrate: await readFile(source, "utf8"),
    });

    let result = expectExecute(await start(root, "orchestrate"), "intake");
    result = expectExecute(await act(root, result, { "goal.md": "goal with source" }), "review");
    result = expectExecute(
      await act(
        root,
        result,
        { "goal-review.md": "source" },
        { status: "completed", branch: "source" },
      ),
      "analyze",
    );
    result = expectExecute(
      await act(
        root,
        result,
        { "source-analysis/analysis.md": "goal conflict" },
        { status: "completed", branch: "gaps" },
      ),
      "intake",
    );
    const context = YAML.parse(await readFile(result.context_path, "utf8")) as {
      inputs: Record<string, unknown>;
    };
    expect(context.inputs.source_analysis).toEqual(
      expect.stringMatching(/source-analysis$/),
    );
  });
});
