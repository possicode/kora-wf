import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { installWorkflowAssets } from "../src/installer.js";

const temporaryRoots: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryRoots.splice(0).map((root) => rm(root, { recursive: true })),
  );
});

describe("installWorkflowAssets", () => {
  it("覆盖同名旧文件，同时保留目标中额外的文件", async () => {
    const sourceRoot = await createSource();
    const targetRoot = await createTemporaryRoot("target");
    await mkdir(path.join(targetRoot, ".agents", "skills", "workflow"), {
      recursive: true,
    });
    await writeFile(
      path.join(targetRoot, ".agents", "skills", "workflow", "SKILL.md"),
      "项目原有内容",
      "utf8",
    );
    await writeFile(path.join(targetRoot, "custom.txt"), "保留我", "utf8");

    const result = await installWorkflowAssets({ sourceRoot, targetRoot });

    assert.equal(result.createdFiles.length, 2);
    assert.deepEqual(result.updatedFiles, [
      path.join(".agents", "skills", "workflow", "SKILL.md"),
    ]);
    assert.equal(
      await readFile(
        path.join(targetRoot, ".agents", "skills", "workflow", "SKILL.md"),
        "utf8",
      ),
      "skill",
    );
    assert.equal(
      await readFile(
        path.join(targetRoot, ".agents", "skills", "workflow", "engine.mjs"),
        "utf8",
      ),
      "engine",
    );
    assert.equal(
      await readFile(
        path.join(
          targetRoot,
          ".agents",
          "skills",
          "workflow",
          "workflows",
          "webapp.yaml",
        ),
        "utf8",
      ),
      "id: webapp\n",
    );
    assert.equal(
      await readFile(path.join(targetRoot, "custom.txt"), "utf8"),
      "保留我",
    );
  });

  it("dry-run 返回计划但不写入目标目录", async () => {
    const sourceRoot = await createSource();
    const targetRoot = await createTemporaryRoot("dry-target");

    const result = await installWorkflowAssets({
      sourceRoot,
      targetRoot,
      dryRun: true,
    });

    assert.equal(result.createdFiles.length, 3);
    assert.equal(result.updatedFiles.length, 0);
    await assert.rejects(
      readFile(
        path.join(
          targetRoot,
          ".agents",
          "skills",
          "workflow",
          "workflows",
          "webapp.yaml",
        ),
        "utf8",
      ),
      { code: "ENOENT" },
    );
  });
});

async function createSource(): Promise<string> {
  const root = await createTemporaryRoot("source");
  const workflowSkill = path.join(root, "skills", "workflow");
  await mkdir(workflowSkill, { recursive: true });
  await writeFile(path.join(workflowSkill, "SKILL.md"), "skill", "utf8");
  await writeFile(path.join(workflowSkill, "engine.mjs"), "engine", "utf8");
  await mkdir(path.join(workflowSkill, "workflows"), { recursive: true });
  await writeFile(
    path.join(workflowSkill, "workflows", "webapp.yaml"),
    "id: webapp\n",
    "utf8",
  );
  return root;
}

async function createTemporaryRoot(prefix: string): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), `workflow-${prefix}-`));
  temporaryRoots.push(root);
  return root;
}
