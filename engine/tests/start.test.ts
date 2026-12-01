import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chooseWorkflow, startRun } from "../src/core/commands.js";
import { EngineAction } from "../src/protocol.js";
import { temporaryRoots, workflowFilePath, workflowSkillRoot, envFor, start, readRunState, createFixture } from "./fixture.js";

describe("start command", () => {
  it("uses the parameter values defined by the workflow", async () => {
    const root = await createFixture();
    const first = await start(root);
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the requirements node");

    const context = await readFile(first.context_path, "utf8");
    expect(context).toContain("project_dir: ./app");

    const runState = JSON.parse(
      await readFile(
        path.join(root, ".workflow", "runs", first.run_id, "run.json"),
        "utf8",
      ),
    ) as { params: Record<string, unknown> };
    expect(runState.params).toEqual({ project_dir: "./app" });
  });

  it("overrides workflow parameter defaults through start options", async () => {
    const root = await createFixture();
    const first = await startRun(envFor(root), { workflow: "test", params: { project_dir: "./custom-app" } });
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the requirements node");

    const context = await readFile(first.context_path, "utf8");
    expect(context).toContain("project_dir: ./custom-app");

    const runState = JSON.parse(
      await readFile(
        path.join(root, ".workflow", "runs", first.run_id, "run.json"),
        "utf8",
      ),
    ) as { params: Record<string, unknown> };
    expect(runState.params).toEqual({ project_dir: "./custom-app" });
  });

  it("ignores parameter names not declared by the workflow", async () => {
    const root = await createFixture();
    const first = await startRun(envFor(root), {
      workflow: "test",
      params: { unknown: "value" },
    });
    expect((await readRunState(root, first.run_id)).params).not.toHaveProperty("unknown");
  });

  it("requires parameters declared without defaults", async () => {
    const root = await createFixture();
    await writeFile(
      workflowFilePath(root, "required"),
      [
        "id: required",
        "params:",
        "  project:",
        "    required: true",
        "    description: Project name",
        "nodes:",
        "  - id: requirements",
        "    skill: webapp-requirements",
        "    inputs:",
        "      project: ${params.project}",
        "    outputs: {}",
        "",
      ].join("\n"),
      "utf8",
    );

    await expect(
      startRun(envFor(root), { workflow: "required" }),
    ).rejects.toThrow("Missing required parameter: project");
    expect(existsSync(path.join(root, ".workflow"))).toBe(false);

    const first = await startRun(envFor(root), { workflow: "required", params: { project: "alpha" } });
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the requirements node");
    expect(await readFile(first.context_path, "utf8")).toContain("project: alpha");
  });

  it("stores run state under the data directory, separate from workspace and resources", async () => {
    const resourceRoot = await createFixture();
    const workspaceRoot = await mkdtemp(path.join(os.tmpdir(), "workflow-workspace-"));
    temporaryRoots.push(workspaceRoot);
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "workflow-data-"));
    temporaryRoots.push(dataDir);
    const skillRoot = workflowSkillRoot(resourceRoot);

    const listed = await chooseWorkflow({ skillRoot });
    if (listed.action !== EngineAction.CHOOSE_WORKFLOW) {
      throw new Error("Expected a workflow list");
    }
    expect(listed.workflows.map((workflow) => workflow.id)).toEqual(["test"]);

    const first = await startRun({ workspaceRoot, skillRoot, dataDir }, { workflow: "test" });
    expect(first.action).toBe(EngineAction.EXECUTE_NODE);
    if (first.action !== EngineAction.EXECUTE_NODE) throw new Error("Expected the first node to execute");

    // run 产物落在用户级数据目录，而非工作区或资源目录。
    expect(first.output_directory).toContain(
      path.join(dataDir, "runs", first.run_id),
    );
    const context = await readFile(first.context_path, "utf8");
    expect(context).toContain("workspace_root:");
    expect(context).not.toContain("project_root:");
    expect(
      await readFile(
        path.join(dataDir, "runs", first.run_id, "run.json"),
        "utf8",
      ),
    ).toContain('"workflow_id": "test"');
    expect(existsSync(path.join(workspaceRoot, ".workflow"))).toBe(false);
    expect(existsSync(path.join(resourceRoot, ".workflow"))).toBe(false);
  });
});
