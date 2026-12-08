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
import {
  installWorkflowAssets,
  loadBundle,
} from "../src/installer.ts";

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
      workflow: workflow("weekly-report", "kw-weekly-writer"),
      skills: { "kw-weekly-writer": { "SKILL.md": "skill", "notes.md": "notes" } },
    });
    const target = await createTarget();

    const loaded = await loadBundle(bundle, target);

    expect(loaded.workflowId).toBe("weekly-report");
    expect(loaded.skills).toEqual(["kw-weekly-writer"]);
    expect(loaded.assets).toEqual([
      expect.objectContaining({
        source: path.join("skills", "kw-weekly-writer"),
        destination: path.join(".agents", "skills", "kw-weekly-writer"),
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

  it("accepts an all-reuse workflow without a skills directory", async () => {
    const bundle = await createBundle({
      workflow: workflow("weekly-report", "kw-existing-writer"),
    });
    const target = await createTarget({ "kw-existing-writer": "existing" });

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
            workflow: workflow("create-workflow", "kw-existing-writer"),
          }),
        message: /保留名称/,
      },
      {
        name: "reserved skill",
        bundle: () =>
          createBundle({
            workflow: workflow("custom", "kora-wf"),
          }),
        message: /内置保留名称/,
      },
      {
        name: "reserved built-in kw skill",
        bundle: () =>
          createBundle({
            workflow: workflow("custom", "kw-create-intake"),
            skills: { "kw-create-intake": { "SKILL.md": "skill" } },
          }),
        message: /内置保留名称/,
      },
      {
        name: "missing kw prefix in workflow",
        bundle: () =>
          createBundle({
            workflow: workflow("custom", "writer"),
          }),
        message: /必须匹配 \^kw-/,
      },
      {
        name: "missing kw prefix in bundle skill",
        bundle: () =>
          createBundle({
            workflow: workflow("custom", "kw-writer"),
            skills: { writer: { "SKILL.md": "skill" } },
          }),
        message: /必须匹配 \^kw-/,
      },
      {
        name: "missing SKILL.md",
        bundle: () =>
          createBundle({
            workflow: workflow("custom", "kw-writer"),
            skills: { "kw-writer": { "notes.md": "notes" } },
          }),
        message: /缺少 SKILL.md/,
      },
      {
        name: "empty skills",
        bundle: async () => {
          const root = await createBundle({ workflow: workflow("custom", "kw-writer") });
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
      workflow: workflow("weekly-report", "kw-existing-writer"),
    });
    const noKora = await createTemporaryRoot("target");
    await expect(loadBundle(bundle, noKora)).rejects.toThrow(/目标未安装 kora-wf/);

    const missingSkill = await createTarget();
    await expect(loadBundle(bundle, missingSkill)).rejects.toThrow(/技能不存在/);
  });
});

describe("bundle installation", () => {
  it("dry-runs without writes and replaces a complete skill directory", async () => {
    const bundle = await createBundle({
      workflow: workflow("weekly-report", "kw-writer"),
      skills: {
        "kw-writer": {
          "SKILL.md": "new skill",
          "new.md": "new file",
        },
      },
    });
    const target = await createTarget({ "kw-writer": "old skill" });
    await writeFile(path.join(target, ".agents", "skills", "kw-writer", "stale.md"), "stale");
    const loaded = await loadBundle(bundle, target);

    const dryRun = await installWorkflowAssets({
      sourceRoot: bundle,
      targetRoot: target,
      assets: loaded.assets,
      dryRun: true,
    });
    expect(dryRun.replacedDirectories).toEqual([path.join(".agents", "skills", "kw-writer")]);
    expect(
      await readFile(path.join(target, ".agents", "skills", "kw-writer", "SKILL.md"), "utf8"),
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
        path.join(".agents", "skills", "kw-writer", "new.md"),
        path.join(".agents", "skills", "kora-wf", "workflows", "weekly-report.yaml"),
      ]),
    );
    expect(
      await readFile(path.join(target, ".agents", "skills", "kw-writer", "SKILL.md"), "utf8"),
    ).toBe("new skill");
    expect(existsSync(path.join(target, ".agents", "skills", "kw-writer", "stale.md"))).toBe(false);
  });

  it("writes nothing when any planned destination conflicts", async () => {
    const bundle = await createBundle({
      workflow: workflow("weekly-report", "kw-writer"),
      skills: { "kw-writer": { "SKILL.md": "new skill" } },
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
    expect(existsSync(path.join(target, ".agents", "skills", "kw-writer"))).toBe(false);
    expect(await readFile(workflowsPath, "utf8")).toBe("not a directory");
  });

  it("exposes bundle metadata through install --from --json", async () => {
    const bundle = await createBundle({
      workflow: workflow("weekly-report", "kw-writer"),
      skills: { "kw-writer": { "SKILL.md": "new skill" } },
    });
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
      bundle,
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
      skills: ["kw-writer"],
      replacedSkills: [],
    });
  });

  it("returns exit code 2 without writes when install --from conflicts", async () => {
    const bundle = await createBundle({
      workflow: workflow("weekly-report", "kw-writer"),
      skills: { "kw-writer": { "SKILL.md": "new skill" } },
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
      bundle,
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
    expect(existsSync(path.join(target, ".agents", "skills", "kw-writer"))).toBe(false);
  });
});

async function createBundle({
  workflow,
  skills = {},
}: {
  workflow: string;
  skills?: Record<string, Record<string, string>>;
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
  return root;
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

function workflow(id: string, skill: string): string {
  return `id: ${id}\nnodes:\n  - id: only\n    skill: ${skill}\n`;
}

async function createTemporaryRoot(prefix: string): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), `workflow-${prefix}-`));
  temporaryRoots.push(root);
  return root;
}
