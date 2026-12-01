import { afterEach } from "vitest";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { advanceRun, continueRun, retryRun, startRun } from "../src/core/commands.js";
import { parseNodeReport } from "../src/cli.js";
import type { EngineEnv } from "../src/protocol.js";
import type { RunState } from "../src/state/schema.js";

export const temporaryRoots: string[] = [];

export const workflowFilePath = (root: string, name: string): string =>
  path.join(root, ".agents", "skills", "kora-wf", "workflows", `${name}.yaml`);

export const workflowSkillRoot = (root: string): string =>
  path.join(root, ".agents", "skills", "kora-wf");

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true })));
});

export interface ReportInput {
  status: string;
  error?: string;
  question?: string;
  branch?: string;
}

export async function act(
  root: string,
  runId: string,
  nodeId: string,
  files: Record<string, string>,
  outcome: ReportInput,
) {
  const outputDir = path.join(root, ".workflow", "runs", runId, "nodes", nodeId, "output");
  await mkdir(outputDir, { recursive: true });

  for (const [relativePath, content] of Object.entries(files)) {
    const absolutePath = path.join(outputDir, relativePath);
    await mkdir(path.dirname(absolutePath), { recursive: true });
    await writeFile(absolutePath, content, "utf8");
  }

  return advance(root, runId, outcome, nodeId, await readRevision(root, runId));
}

/** run 状态与产物统一放在 root/.workflow 下，与工作区、资源目录隔离。 */
export function envFor(root: string): EngineEnv {
  return {
    workspaceRoot: root,
    skillRoot: workflowSkillRoot(root),
    dataDir: path.join(root, ".workflow"),
  };
}

export function start(root: string) {
  return startRun(envFor(root), { workflow: "test" });
}

export function proceed(root: string, runId: string) {
  return continueRun(envFor(root), { runId });
}

export function retryNode(root: string, runId: string, node: string) {
  return retryRun(envFor(root), { runId, node });
}

/** 与 CLI 一致：原始上报字段先经 parseNodeReport 解析，再交给引擎。 */
export async function advance(
  root: string,
  runId: string,
  outcome: ReportInput = { status: "completed" },
  node?: string,
  revision?: number,
) {
  return advanceRun(envFor(root), {
    runId,
    ...(node !== undefined ? { node } : {}),
    ...(revision !== undefined ? { revision } : {}),
    report: parseNodeReport(outcome),
  });
}

export async function readRevision(root: string, runId: string): Promise<number> {
  const state = JSON.parse(
    await readFile(path.join(root, ".workflow", "runs", runId, "run.json"), "utf8"),
  ) as { revision: number };
  return state.revision;
}

export async function readRunState(root: string, runId: string): Promise<RunState> {
  return JSON.parse(
    await readFile(path.join(root, ".workflow", "runs", runId, "run.json"), "utf8"),
  ) as RunState;
}

export function requirementsFiles(): Record<string, string> {
  return {
    "requirements.md": "# Requirements\n",
    "fragments/REQ-001.md": "# REQ-001\n",
    "open-questions.md": "无\n",
  };
}

export function solutionFiles(): Record<string, string> {
  return { "solution.md": "# Solution\n" };
}

export function buildFiles(): Record<string, string> {
  return { "build-report.md": "# Build\n" };
}

export function verifyFiles(): Record<string, string> {
  return { "verification.md": "# Verification\n" };
}

export async function completeWorkflow(root: string, runId: string) {
  for (const [nodeId, files] of [
    ["requirements", requirementsFiles()],
    ["solution", solutionFiles()],
    ["build", buildFiles()],
    ["verify", verifyFiles()],
  ] as const) {
    const result = await act(root, runId, nodeId, files, {
      status: "completed",
    });
    if (nodeId === "verify") return result;
  }
  throw new Error("Workflow fixture has no verification node");
}

export async function createFixture(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "workflow-engine-"));
  temporaryRoots.push(root);
  await mkdir(path.join(root, ".agents", "skills", "kora-wf", "workflows"), {
    recursive: true,
  });

  for (const skill of [
    "webapp-requirements",
    "webapp-solution-review",
    "webapp-build",
    "webapp-verify",
  ]) {
    const skillDir = path.join(root, ".agents", "skills", skill);
    await mkdir(skillDir, { recursive: true });
    await writeFile(
      path.join(skillDir, "SKILL.md"),
      `---\nname: ${skill}\ndescription: Fixture skill.\n---\n`,
      "utf8",
    );
  }

  await writeFile(
    workflowFilePath(root, "test"),
    `id: test
params:
  project_dir:
    default: ./app
    description: WebApp project directory
nodes:
  - id: requirements
    skill: webapp-requirements
    next: solution
    inputs:
      project_dir: \${params.project_dir}
    outputs:
      requirements:
        path: requirements.md
        type: file
      fragments:
        path: fragments
        type: directory
      open_questions:
        path: open-questions.md
        type: file
  - id: solution
    skill: webapp-solution-review
    next: build
    inputs:
      requirements: \${nodes.requirements.outputs.requirements}
    outputs:
      solution:
        path: solution.md
        type: file
  - id: build
    skill: webapp-build
    next: verify
    inputs:
      solution: \${nodes.solution.outputs.solution}
    outputs:
      build_report:
        path: build-report.md
        type: file
  - id: verify
    skill: webapp-verify
    inputs:
      build_report: \${nodes.build.outputs.build_report}
    outputs:
      verification:
        path: verification.md
        type: file
`,
    "utf8",
  );

  return root;
}

export function startBranchWorkflow(root: string) {
  return startRun(envFor(root), { workflow: "branch" });
}

export function startNestedBranchWorkflow(root: string) {
  return startRun(envFor(root), { workflow: "nested" });
}

export async function createBranchFixture(): Promise<string> {
  const root = await createFixture();
  await writeFile(
    workflowFilePath(root, "branch"),
    `id: branch
nodes:
  - id: start
    skill: webapp-requirements
    next: decide
    outputs:
      seed:
        path: seed.md
        type: file
  - id: decide
    skill: webapp-solution-review
    branch:
      approved: left
      revise: right
    outputs: {}
  - id: left
    skill: webapp-build
    next: left_leaf
    outputs: {}
  - id: left_leaf
    skill: webapp-verify
    next: merge
    outputs:
      report:
        path: report.md
        type: file
  - id: right
    skill: webapp-build
    next: right_leaf
    outputs: {}
  - id: right_leaf
    skill: webapp-verify
    next: merge
    outputs:
      report:
        path: report.md
        type: file
  - id: merge
    skill: webapp-verify
    next: final
    inputs:
      seed: \${nodes.start.outputs.seed}
    outputs: {}
  - id: final
    skill: webapp-requirements
    outputs: {}
`,
    "utf8",
  );
  return root;
}

export async function createNestedBranchFixture(): Promise<string> {
  const root = await createFixture();
  await writeFile(
    workflowFilePath(root, "nested"),
    `id: nested
nodes:
  - id: start
    skill: webapp-requirements
    next: outer
    outputs: {}
  - id: outer
    skill: webapp-solution-review
    branch:
      approved: inner
      revise: right
    outputs: {}
  - id: inner
    skill: webapp-solution-review
    branch:
      fast: fast
      full: full
    outputs: {}
  - id: fast
    skill: webapp-build
    next: fast_leaf
    outputs: {}
  - id: fast_leaf
    skill: webapp-verify
    next: merge
    outputs:
      report:
        path: report.md
        type: file
  - id: full
    skill: webapp-build
    next: full_leaf
    outputs: {}
  - id: full_leaf
    skill: webapp-verify
    next: merge
    outputs:
      report:
        path: report.md
        type: file
  - id: right
    skill: webapp-build
    outputs: {}
  - id: merge
    skill: webapp-verify
    outputs: {}
`,
    "utf8",
  );
  return root;
}
