import { existsSync } from "node:fs";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { installWorkflowAssets } from "../src/install/installer.ts";

const temporaryRoots: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryRoots.splice(0).map((root) => rm(root, { recursive: true })),
  );
});

describe("installWorkflowAssets", () => {
  it("技能目录整目录替换，skills 目录与目标其他文件保留", async () => {
    const sourceRoot = await createSource();
    const targetRoot = await createTemporaryRoot("target");
    await mkdir(path.join(targetRoot, ".agents", "skills", "kora-wf"), {
      recursive: true,
    });
    await writeFile(
      path.join(targetRoot, ".agents", "skills", "kora-wf", "SKILL.md"),
      "项目原有内容",
      "utf8",
    );
    await writeFile(
      path.join(targetRoot, ".agents", "skills", "kora-wf", "stale.md"),
      "旧版残留",
      "utf8",
    );
    await writeFile(path.join(targetRoot, "custom.txt"), "保留我", "utf8");

    const result = await installWorkflowAssets({ sourceRoot, targetRoot });

    expect(result.replacedDirectories).toEqual([
      path.join(".agents", "skills", "kora-wf"),
    ]);
    expect(result.createdFiles).toHaveLength(2);
    expect(result.updatedFiles).toEqual([
      path.join(".agents", "skills", "kora-wf", "SKILL.md"),
    ]);
    expect(
      await readFile(
        path.join(targetRoot, ".agents", "skills", "kora-wf", "SKILL.md"),
        "utf8",
      ),
    ).toBe("skill");
    expect(
      existsSync(path.join(targetRoot, ".agents", "skills", "kora-wf", "stale.md")),
    ).toBe(false);
    expect(
      await readFile(
        path.join(targetRoot, ".agents", "skills", "kora-wf", "engine.mjs"),
        "utf8",
      ),
    ).toBe("engine");
    expect(
      await readFile(
        path.join(
          targetRoot,
          ".agents",
          "skills",
          "kora-wf",
          "assets",
          "workflows",
          "orchestrate.yaml",
        ),
        "utf8",
      ),
    ).toBe("id: orchestrate\n");
    expect(await readFile(path.join(targetRoot, "custom.txt"), "utf8")).toBe(
      "保留我",
    );
  });

  it("随包重装保留 bundle 安装的 workflow yaml", async () => {
    const sourceRoot = await createSource();
    const targetRoot = await createTemporaryRoot("preserve-target");
    const workflowsRoot = path.join(
      targetRoot,
      ".agents",
      "skills",
      "kora-wf",
      "assets",
      "workflows",
    );
    await mkdir(workflowsRoot, { recursive: true });
    await writeFile(
      path.join(workflowsRoot, "orchestrate.yaml"),
      "id: old-orchestrate\n",
      "utf8",
    );
    await writeFile(
      path.join(workflowsRoot, "weekly-report.yaml"),
      "id: weekly-report\n",
      "utf8",
    );

    const result = await installWorkflowAssets({ sourceRoot, targetRoot });

    expect(result.replacedDirectories).toEqual([
      path.join(".agents", "skills", "kora-wf"),
    ]);
    expect(
      await readFile(path.join(workflowsRoot, "orchestrate.yaml"), "utf8"),
    ).toBe("id: orchestrate\n");
    expect(
      await readFile(path.join(workflowsRoot, "weekly-report.yaml"), "utf8"),
    ).toBe("id: weekly-report\n");
  });

  it("dry-run 返回计划但不写入目标目录", async () => {
    const sourceRoot = await createSource();
    const targetRoot = await createTemporaryRoot("dry-target");

    const result = await installWorkflowAssets({
      sourceRoot,
      targetRoot,
      dryRun: true,
    });

    expect(result.createdFiles).toHaveLength(3);
    expect(result.updatedFiles).toHaveLength(0);
    await expect(
      readFile(
        path.join(
          targetRoot,
          ".agents",
          "skills",
          "kora-wf",
          "assets",
          "workflows",
          "orchestrate.yaml",
        ),
        "utf8",
      ),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });
});

async function createSource(): Promise<string> {
  const root = await createTemporaryRoot("source");
  const workflowSkill = path.join(root, "kora-wf");
  await mkdir(workflowSkill, { recursive: true });
  await writeFile(path.join(workflowSkill, "SKILL.md"), "skill", "utf8");
  await writeFile(path.join(workflowSkill, "engine.mjs"), "engine", "utf8");
  await mkdir(path.join(workflowSkill, "assets", "workflows"), { recursive: true });
  await writeFile(
    path.join(workflowSkill, "assets", "workflows", "orchestrate.yaml"),
    "id: orchestrate\n",
    "utf8",
  );
  return root;
}

async function createTemporaryRoot(prefix: string): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), `workflow-${prefix}-`));
  temporaryRoots.push(root);
  return root;
}
