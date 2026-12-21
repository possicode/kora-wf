import { existsSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Command } from "commander";
import { afterEach, describe, expect, it, vi } from "vitest";
import { registerInstallCommand } from "../src/commands/install.ts";
import { packBundle } from "../src/bundle/pack.ts";
import {
  installWorkflowAssets,
  loadBundle,
} from "../src/install/installer.ts";

const temporaryRoots: string[] = [];
const originalCwd = process.cwd();

afterEach(async () => {
  process.chdir(originalCwd);
  process.exitCode = undefined;
  vi.restoreAllMocks();
  await Promise.all(
    temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe("loadBundle", () => {
  it("loads bundled skills before the workflow asset", async () => {
    const bundle = await createBundle({
      workflow: workflow("weekly-report", "kw-weekly-report-writer"),
      skills: { "kw-weekly-report-writer": { "SKILL.md": skillDoc("kw-weekly-report-writer"), "notes.md": "notes" } },
    });
    const target = await createTarget();

    const loaded = await loadBundle(bundle, target);

    expect(loaded.workflowId).toBe("weekly-report");
    expect(loaded.skills).toEqual(["kw-weekly-report-writer"]);
    expect(loaded.assets).toEqual([
      expect.objectContaining({
        source: path.join("skills", "kw-weekly-report-writer"),
        destination: path.join(".agents", "skills", "kw-weekly-report-writer"),
        mode: "replace-directory",
      }),
      expect.objectContaining({
        source: "workflow.yaml",
        destination: path.join(
          ".agents",
          "skills",
          "kora-wf",
          "workflows",
          "weekly-report.yaml",
        ),
        mode: "merge",
      }),
    ]);
  });

  it("accepts a workflow without a skills directory", async () => {
    const bundle = await createBundle({
      workflow: workflow("weekly-report", "kw-weekly-report-writer"),
    });
    const target = await createTarget({ "kw-weekly-report-writer": "existing" });

    const loaded = await loadBundle(bundle, target);
    expect(loaded.skills).toEqual([]);
    expect(loaded.assets).toHaveLength(1);
  });

  it("rejects invalid workflows, reserved names and incomplete skills", async () => {
    const target = await createTarget();
    const cases: Array<{
      name: string;
      bundle: () => Promise<string>;
      message: RegExp;
    }> = [
      {
        name: "invalid graph",
        bundle: () =>
          createBundle({
            workflow: "id: broken\nnodes:\n  - id: first\n    skill: missing\n    next: ghost\n",
          }),
        message: /unknown node/,
      },
      {
        name: "reserved workflow id",
        bundle: () =>
          createBundle({
            workflow: workflow("orchestrate", "kw-orchestrate-writer"),
          }),
        message: /Workflow id "orchestrate" is reserved/,
      },
      {
        name: "reserved skill",
        bundle: () =>
          createBundle({
            workflow: workflow("custom", "kora-wf"),
          }),
        message: /reserved skill "kora-wf"/,
      },
      {
        name: "reserved orchestrate skill",
        bundle: () =>
          createBundle({
            workflow: workflow("custom", "kw-orchestrate-intake"),
            skills: { "kw-orchestrate-intake": { "SKILL.md": "skill" } },
          }),
        message: /保留名称，不能覆盖/,
      },
      {
        name: "missing kw prefix in workflow",
        bundle: () =>
          createBundle({
            workflow: workflow("custom", "writer"),
          }),
        message: /skill "writer" must match \^kw-/,
      },
      {
        name: "missing kw prefix in bundle skill",
        bundle: () =>
          createBundle({
            workflow: workflow("custom", "kw-custom-writer"),
            skills: { writer: { "SKILL.md": "skill" } },
          }),
        message: /必须匹配 \^kw-/,
      },
      {
        name: "bundled skill breaks the doc contract",
        bundle: () =>
          createBundle({
            workflow: workflow("custom", "kw-custom-writer"),
            skills: { "kw-custom-writer": { "SKILL.md": "skill" } },
          }),
        message: /Skill "kw-custom-writer" \(node "only"\): SKILL.md must start with YAML frontmatter/,
      },
      {
        name: "missing SKILL.md",
        bundle: () =>
          createBundle({
            workflow: workflow("custom", "kw-custom-writer"),
            skills: { "kw-custom-writer": { "notes.md": "notes" } },
          }),
        message: /缺少 SKILL.md/,
      },
      {
        name: "empty skills",
        bundle: async () => {
          const root = await createBundle({ workflow: workflow("custom", "kw-custom-writer") });
          await mkdir(path.join(root, "skills"));
          return root;
        },
        message: /skills 目录为空/,
      },
    ];

    for (const item of cases) {
      const bundle = await item.bundle();
      await expect(loadBundle(bundle, target), item.name).rejects.toThrow(item.message);
    }
  });

  it("requires kora-wf and every referenced skill in the target", async () => {
    const bundle = await createBundle({
      workflow: workflow("weekly-report", "kw-weekly-report-writer"),
    });
    const noKora = await createTemporaryRoot("target");
    await expect(loadBundle(bundle, noKora)).rejects.toThrow(/目标未安装 kora-wf/);

    const missingSkill = await createTarget();
    await expect(loadBundle(bundle, missingSkill)).rejects.toThrow(
      /references missing skill "kw-weekly-report-writer"/,
    );
  });

  it("does not check docs of skills installed in the target", async () => {
    const bundle = await createBundle({
      workflow: workflow("weekly-report", "kw-weekly-report-writer"),
    });
    const target = await createTarget({ "kw-weekly-report-writer": "not a contract-shaped doc" });
    await expect(loadBundle(bundle, target)).resolves.toMatchObject({ workflowId: "weekly-report" });
  });

  it("loads external skill snapshots as install-external assets", async () => {
    const bundle = await createBundle({
      workflow: workflow("weekly-report", "kw-weekly-report-writer", ["antv-g2-chart"]),
      skills: {
        "kw-weekly-report-writer": {
          "SKILL.md": skillDoc("kw-weekly-report-writer", ["antv-g2-chart"]),
        },
      },
      externalSkills: {
        "antv-g2-chart": {
          "SKILL.md": "# external\n",
          "scripts/render.js": "console.log('chart');\n",
        },
      },
    });
    const target = await createTarget();

    const loaded = await loadBundle(bundle, target);

    expect(loaded.externalSkills).toEqual(["antv-g2-chart"]);
    expect(loaded.assets).toEqual([
      expect.objectContaining({
        source: path.join("skills", "kw-weekly-report-writer"),
        destination: path.join(".agents", "skills", "kw-weekly-report-writer"),
        mode: "replace-directory",
      }),
      expect.objectContaining({
        source: path.join("external", "antv-g2-chart"),
        destination: path.join(".agents", "skills", "antv-g2-chart"),
        mode: "install-external",
      }),
      expect.objectContaining({
        source: "workflow.yaml",
        destination: path.join(
          ".agents",
          "skills",
          "kora-wf",
          "workflows",
          "weekly-report.yaml",
        ),
        mode: "merge",
      }),
    ]);
  });

  it("rejects missing external snapshots and mismatched lock files", async () => {
    const workflowWithExternal = workflow("custom", "kw-custom-writer", ["antv-g2-chart"]);
    const adapter = {
      "kw-custom-writer": {
        "SKILL.md": skillDoc("kw-custom-writer", ["antv-g2-chart"]),
      },
    };
    const missing = await createBundle({
      workflow: workflowWithExternal,
      skills: adapter,
    });
    await expect(loadBundle(missing, await createTarget())).rejects.toThrow(
      /references missing external skill "antv-g2-chart"/,
    );

    const mismatched = await createBundle({
      workflow: workflowWithExternal,
      skills: adapter,
      externalSkills: { "antv-g2-chart": { "SKILL.md": "# external\n" } },
    });
    await writeFile(
      path.join(mismatched, "external.lock.json"),
      JSON.stringify({
        schema_version: 1,
        skills: { "antv-g2-chart": { digest: "sha256:stale" } },
      }),
      "utf8",
    );
    await expect(loadBundle(mismatched, await createTarget())).rejects.toThrow(
      /摘要与 external\/ 快照不一致/,
    );

    const unused = await createBundle({
      workflow: workflow("custom", "kw-custom-writer"),
      skills: { "kw-custom-writer": { "SKILL.md": skillDoc("kw-custom-writer") } },
      externalSkills: { "antv-g2-chart": { "SKILL.md": "# external\n" } },
    });
    await expect(loadBundle(unused, await createTarget())).rejects.toThrow(
      /未被 workflow 使用：antv-g2-chart/,
    );
  });
});

describe("bundle installation", () => {
  it("dry-runs without writes and replaces a complete skill directory", async () => {
    const bundle = await createBundle({
      workflow: workflow("weekly-report", "kw-weekly-report-writer"),
      skills: {
        "kw-weekly-report-writer": {
          "SKILL.md": NEW_SKILL,
          "new.md": "new file",
        },
      },
    });
    const target = await createTarget({ "kw-weekly-report-writer": "old skill" });
    await writeFile(path.join(target, ".agents", "skills", "kw-weekly-report-writer", "stale.md"), "stale");
    const loaded = await loadBundle(bundle, target);

    const dryRun = await installWorkflowAssets({
      sourceRoot: bundle,
      targetRoot: target,
      assets: loaded.assets,
      dryRun: true,
    });
    expect(dryRun.replacedDirectories).toEqual([path.join(".agents", "skills", "kw-weekly-report-writer")]);
    expect(
      await readFile(path.join(target, ".agents", "skills", "kw-weekly-report-writer", "SKILL.md"), "utf8"),
    ).toBe("old skill");
    expect(
      existsSync(path.join(target, ".agents", "skills", "kora-wf", "workflows", "weekly-report.yaml")),
    ).toBe(false);

    const installed = await installWorkflowAssets({
      sourceRoot: bundle,
      targetRoot: target,
      assets: loaded.assets,
    });
    expect(installed.createdFiles).toEqual(
      expect.arrayContaining([
        path.join(".agents", "skills", "kw-weekly-report-writer", "new.md"),
        path.join(".agents", "skills", "kora-wf", "workflows", "weekly-report.yaml"),
      ]),
    );
    expect(
      await readFile(path.join(target, ".agents", "skills", "kw-weekly-report-writer", "SKILL.md"), "utf8"),
    ).toBe(NEW_SKILL);
    expect(existsSync(path.join(target, ".agents", "skills", "kw-weekly-report-writer", "stale.md"))).toBe(false);
  });

  it("writes nothing when any planned destination conflicts", async () => {
    const bundle = await createBundle({
      workflow: workflow("weekly-report", "kw-weekly-report-writer"),
      skills: { "kw-weekly-report-writer": { "SKILL.md": NEW_SKILL } },
    });
    const target = await createTarget();
    const workflowsPath = path.join(
      target,
      ".agents",
      "skills",
      "kora-wf",
      "workflows",
    );
    await writeFile(workflowsPath, "not a directory");
    const loaded = await loadBundle(bundle, target);

    const result = await installWorkflowAssets({
      sourceRoot: bundle,
      targetRoot: target,
      assets: loaded.assets,
    });

    expect(result.conflicts).not.toHaveLength(0);
    expect(existsSync(path.join(target, ".agents", "skills", "kw-weekly-report-writer"))).toBe(false);
    expect(await readFile(workflowsPath, "utf8")).toBe("not a directory");
  });

  it("exposes bundle metadata through install --from --json", async () => {
    const bundle = await createBundle({
      workflow: workflow("weekly-report", "kw-weekly-report-writer"),
      skills: { "kw-weekly-report-writer": { "SKILL.md": NEW_SKILL } },
    });
    const archive = await packToZip(bundle);
    const target = await createTarget();
    process.chdir(target);
    let stdout = "";
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      stdout += String(chunk);
      return true;
    });
    vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const program = new Command();
    registerInstallCommand(program, { sourceRoot: path.join(target, "unused") });

    await program.parseAsync([
      "node",
      "kora-wf",
      "install",
      "--from",
      archive,
      "--scope",
      "project",
      "--json",
    ]);

    expect(process.exitCode).toBeUndefined();
    expect(JSON.parse(stdout)).toMatchObject({
      status: "succeeded",
      scope: "project",
      source: "bundle",
      workflow_id: "weekly-report",
      skills: ["kw-weekly-report-writer"],
      replacedSkills: [],
    });
  });

  it("installs external snapshots, reuses identical ones, and conflicts on different content", async () => {
    const bundle = await createBundle({
      workflow: workflow("weekly-report", "kw-weekly-report-writer", ["antv-g2-chart"]),
      skills: {
        "kw-weekly-report-writer": {
          "SKILL.md": skillDoc("kw-weekly-report-writer", ["antv-g2-chart"]),
        },
      },
      externalSkills: {
        "antv-g2-chart": {
          "SKILL.md": "# external\n",
          "scripts/render.js": "console.log('chart');\n",
        },
      },
    });
    const target = await createTarget();
    const loaded = await loadBundle(bundle, target);

    const first = await installWorkflowAssets({
      sourceRoot: bundle,
      targetRoot: target,
      assets: loaded.assets,
    });
    expect(first.conflicts).toEqual([]);
    expect(first.reusedDirectories).toEqual([]);
    expect(
      await readFile(path.join(target, ".agents", "skills", "antv-g2-chart", "SKILL.md"), "utf8"),
    ).toBe("# external\n");
    expect(
      await readFile(
        path.join(target, ".agents", "skills", "antv-g2-chart", "scripts", "render.js"),
        "utf8",
      ),
    ).toContain("chart");

    const second = await installWorkflowAssets({
      sourceRoot: bundle,
      targetRoot: target,
      assets: loaded.assets,
    });
    expect(second.reusedDirectories).toEqual([path.join(".agents", "skills", "antv-g2-chart")]);
    expect(second.createdFiles).toEqual([]);

    await writeFile(
      path.join(target, ".agents", "skills", "antv-g2-chart", "SKILL.md"),
      "local changed",
      "utf8",
    );
    const conflict = await installWorkflowAssets({
      sourceRoot: bundle,
      targetRoot: target,
      assets: loaded.assets,
    });
    expect(conflict.conflicts).toContainEqual(
      expect.objectContaining({
        path: path.join(target, ".agents", "skills", "antv-g2-chart"),
        reason: expect.stringMatching(/外部技能已存在且内容不同/),
      }),
    );
    expect(
      await readFile(path.join(target, ".agents", "skills", "antv-g2-chart", "SKILL.md"), "utf8"),
    ).toBe("local changed");

    const updated = await installWorkflowAssets({
      sourceRoot: bundle,
      targetRoot: target,
      assets: loaded.assets,
      updateExternal: true,
    });
    expect(updated.conflicts).toEqual([]);
    expect(
      await readFile(path.join(target, ".agents", "skills", "antv-g2-chart", "SKILL.md"), "utf8"),
    ).toBe("# external\n");
  });

  it("installs external skills from a zip and reports them in json", async () => {
    const bundle = await createBundle({
      workflow: workflow("weekly-report", "kw-weekly-report-writer", ["antv-g2-chart"]),
      skills: {
        "kw-weekly-report-writer": {
          "SKILL.md": skillDoc("kw-weekly-report-writer", ["antv-g2-chart"]),
        },
      },
      externalSkills: { "antv-g2-chart": { "SKILL.md": "# external\n" } },
    });
    const archive = await packToZip(bundle);
    const target = await createTarget();
    process.chdir(target);
    const runInstall = async () => {
      let stdout = "";
      vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
        stdout += String(chunk);
        return true;
      });
      vi.spyOn(process.stderr, "write").mockReturnValue(true);
      const program = new Command();
      registerInstallCommand(program, { sourceRoot: path.join(target, "unused") });
      await program.parseAsync([
        "node",
        "kora-wf",
        "install",
        "--from",
        archive,
        "--scope",
        "project",
        "--json",
      ]);
      return JSON.parse(stdout) as Record<string, unknown>;
    };

    expect(await runInstall()).toMatchObject({
      status: "succeeded",
      externalSkills: ["antv-g2-chart"],
      reusedExternalSkills: [],
    });
    expect(
      await readFile(path.join(target, ".agents", "skills", "antv-g2-chart", "SKILL.md"), "utf8"),
    ).toBe("# external\n");
    expect(await runInstall()).toMatchObject({
      status: "succeeded",
      externalSkills: ["antv-g2-chart"],
      reusedExternalSkills: ["antv-g2-chart"],
    });
  });

  it("returns exit code 2 without writes when install --from conflicts", async () => {
    const bundle = await createBundle({
      workflow: workflow("weekly-report", "kw-weekly-report-writer"),
      skills: { "kw-weekly-report-writer": { "SKILL.md": NEW_SKILL } },
    });
    const archive = await packToZip(bundle);
    const target = await createTarget();
    const workflowsPath = path.join(
      target,
      ".agents",
      "skills",
      "kora-wf",
      "workflows",
    );
    await writeFile(workflowsPath, "not a directory");
    process.chdir(target);
    let stdout = "";
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      stdout += String(chunk);
      return true;
    });
    vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const program = new Command();
    registerInstallCommand(program, { sourceRoot: path.join(target, "unused") });

    await program.parseAsync([
      "node",
      "kora-wf",
      "install",
      "--from",
      archive,
      "--scope",
      "project",
      "--json",
    ]);

    expect(process.exitCode).toBe(2);
    expect(JSON.parse(stdout)).toMatchObject({
      status: "completed_with_conflicts",
      conflicts: [
        expect.objectContaining({ path: expect.stringMatching(/workflows$/) }),
      ],
    });
    expect(existsSync(path.join(target, ".agents", "skills", "kw-weekly-report-writer"))).toBe(false);
  });
});

async function createBundle({
  workflow,
  skills = {},
  externalSkills = {},
}: {
  workflow: string;
  skills?: Record<string, Record<string, string>>;
  externalSkills?: Record<string, Record<string, string>>;
}): Promise<string> {
  const root = await createTemporaryRoot("bundle");
  await writeFile(path.join(root, "workflow.yaml"), workflow, "utf8");
  for (const [skill, files] of Object.entries(skills)) {
    const skillRoot = path.join(root, "skills", skill);
    await mkdir(skillRoot, { recursive: true });
    for (const [name, content] of Object.entries(files)) {
      const file = path.join(skillRoot, name);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, content, "utf8");
    }
  }
  for (const [skill, files] of Object.entries(externalSkills)) {
    const skillRoot = path.join(root, "external", skill);
    await mkdir(skillRoot, { recursive: true });
    for (const [name, content] of Object.entries(files)) {
      const file = path.join(skillRoot, name);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, content, "utf8");
    }
  }
  return root;
}

/** `install --from` 只接受 zip，先把测试用的 bundle 目录打包。 */
async function packToZip(bundle: string): Promise<string> {
  const archive = path.join(await createTemporaryRoot("archive"), "bundle.zip");
  await packBundle({ bundleRoot: bundle, output: archive });
  return archive;
}

async function createTarget(skills: Record<string, string> = {}): Promise<string> {
  const root = await createTemporaryRoot("target");
  const kora = path.join(root, ".agents", "skills", "kora-wf");
  await mkdir(kora, { recursive: true });
  await writeFile(path.join(kora, "SKILL.md"), "kora", "utf8");
  for (const [skill, content] of Object.entries(skills)) {
    const skillRoot = path.join(root, ".agents", "skills", skill);
    await mkdir(skillRoot, { recursive: true });
    await writeFile(path.join(skillRoot, "SKILL.md"), content, "utf8");
  }
  return root;
}

function workflow(id: string, skill: string, uses: readonly string[] = []): string {
  return [
    `id: ${id}`,
    "nodes:",
    "  - id: only",
    `    skill: ${skill}`,
    ...(uses.length > 0 ? [`    uses: [${uses.join(", ")}]`] : []),
    "",
  ].join("\n");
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

const NEW_SKILL = skillDoc("kw-weekly-report-writer");

async function createTemporaryRoot(prefix: string): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), `workflow-${prefix}-`));
  temporaryRoots.push(root);
  return root;
}
