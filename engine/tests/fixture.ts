import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect } from "vitest";
import { parseNodeReport, type RawNodeReport } from "../src/cli/parse.ts";
import { advanceRun } from "../src/orchestration/commands/advance.ts";
import { answerRun } from "../src/orchestration/commands/answer.ts";
import { continueRun } from "../src/orchestration/commands/continue.ts";
import { retryRun } from "../src/orchestration/commands/retry.ts";
import { startRun } from "../src/orchestration/commands/start.ts";
import {
  EngineAction,
  type EngineEnv,
  type ExecuteNode,
  type RequestInput,
  type RunProgress,
} from "../src/protocol/commands.ts";
import type { RunState } from "../src/run/schema.ts";

/** 临时目录放在仓库内（已被 git 忽略），避免依赖系统临时目录。 */
const TEMP_ROOT = fileURLToPath(new URL("../../.workflow/test-tmp/", import.meta.url));
const created: string[] = [];

afterEach(async () => {
  await Promise.all(created.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

/** 新建一个测试根目录，workflows/ 下写入给定工作流。 */
export async function createRoot(workflows: Record<string, string> = {}): Promise<string> {
  await mkdir(TEMP_ROOT, { recursive: true });
  const root = await mkdtemp(path.join(TEMP_ROOT, "engine-"));
  created.push(root);
  await mkdir(path.join(root, "workflows"), { recursive: true });
  for (const [name, yaml] of Object.entries(workflows)) {
    await writeWorkflow(root, name, yaml);
  }
  return root;
}

export async function writeWorkflow(root: string, name: string, yaml: string): Promise<void> {
  await writeFile(path.join(root, "workflows", `${name}.yaml`), yaml, "utf8");
}

export function envFor(root: string): EngineEnv {
  return {
    workspaceRoot: root,
    dataDir: path.join(root, "home"),
    workflowDir: path.join(root, "workflows"),
    resolveExternalSkill: (skill) => {
      const directory = path.join(root, ".agents", "skills", skill);
      return existsSync(path.join(directory, "SKILL.md")) ? directory : undefined;
    },
  };
}

export function start(
  root: string,
  workflow: string,
  params?: Record<string, string>,
  title = "test run",
) {
  return startRun(envFor(root), { workflow, title, ...(params ? { params } : {}) });
}

export function proceed(root: string, runId: string) {
  return continueRun(envFor(root), { runId });
}

export function retry(root: string, runId: string, node: string) {
  return retryRun(envFor(root), { runId, node });
}

export function answer(root: string, handoff: RequestInput, text: string) {
  return answerRun(envFor(root), { runId: handoff.run_id, ticket: handoff.ticket, answer: text });
}

/** 把文件写进交接给出的 output_directory。 */
export async function writeOutputs(
  handoff: { output_directory: string },
  files: Record<string, string>,
): Promise<void> {
  for (const [relative, content] of Object.entries(files)) {
    const file = path.join(handoff.output_directory, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content, "utf8");
  }
}

/** 模拟 agent 执行一个节点：写产物，再用交接的 ticket 上报（与 CLI 一样先经 parseNodeReport）。 */
export async function act(
  root: string,
  handoff: ExecuteNode,
  files: Record<string, string> = {},
  report: RawNodeReport = { status: "completed" },
): Promise<RunProgress> {
  await writeOutputs(handoff, files);
  return advanceRun(envFor(root), {
    runId: handoff.run_id,
    ticket: handoff.ticket,
    report: parseNodeReport(report),
  });
}

export function expectExecute(result: RunProgress, nodeId: string): ExecuteNode {
  expect(result).toMatchObject({ action: EngineAction.EXECUTE_NODE, node_id: nodeId });
  return result as ExecuteNode;
}

export function expectRequest(result: RunProgress, nodeId: string): RequestInput {
  expect(result).toMatchObject({ action: EngineAction.REQUEST_INPUT, node_id: nodeId });
  return result as RequestInput;
}

export async function readState(root: string, runId: string): Promise<RunState> {
  const file = path.join(root, "home", "runs", runId, "run.json");
  return JSON.parse(await readFile(file, "utf8")) as RunState;
}

export function runDir(root: string, runId: string): string {
  return path.join(root, "home", "runs", runId);
}

/** 满足节点技能文档契约的最小 SKILL.md；io 为 inputs 与 outputs 键，branches 为分支键。 */
export function skillDoc(
  name: string,
  {
    io = [],
    branches = [],
    externals = [],
  }: { io?: readonly string[]; branches?: readonly string[]; externals?: readonly string[] } = {},
): string {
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
    ...io.map((key) => `- \`${key}\`：说明。`),
    "",
    "### 输出",
    "",
    ...externals.map((key) => `- \`${key}\`：外部技能。`),
    "",
    "## 节点结果判定",
    "",
    `- \`completed\`：完成。${branches.map((branch) => ` \`${branch}\``).join("")}`,
    "- `failed`：失败。",
    "",
  ].join("\n");
}

// ─── 工作流样例 ──────────────────────────────────────────────────────────────

/** 线性：plan → build → verify。 */
export const LINEAR = `
id: linear
params:
  project_dir:
    default: ./app
nodes:
  - id: plan
    skill: planner
    next: build
    inputs:
      project_dir: \${params.project_dir}
    outputs:
      plan: { path: plan.md }
      notes: { path: notes, type: directory }
  - id: build
    skill: builder
    next: verify
    inputs:
      plan: \${nodes.plan.outputs.plan}
    outputs:
      report: { path: report.md }
      extra: { path: extra.md, required: false }
  - id: verify
    skill: verifier
    inputs:
      report: \${nodes.build.outputs.report}
      extra: \${nodes.build.outputs.extra?}
    outputs:
      verification: { path: verification.md }
`;

/** 分支 + 循环：review 选择 approved 结束、revise 回到 fix → review。 */
export const LOOP = `
id: loop
nodes:
  - id: draft
    skill: writer
    next: review
    outputs:
      doc: { path: doc.md }
  - id: review
    skill: reviewer
    branch:
      approved: $end
      revise: fix
    inputs:
      doc: \${nodes.draft.outputs.doc}
      fix: \${nodes.fix.outputs.patch?}
    outputs:
      review: { path: review.md }
  - id: fix
    skill: writer
    next: review
    inputs:
      review: \${nodes.review.outputs.review}
      previous: \${nodes.fix.outputs.patch?}
    outputs:
      patch: { path: patch.md }
`;

/** XOR 分支后汇合：decide → (left | right) → merge。 */
export const BRANCH = `
id: branch
nodes:
  - id: decide
    skill: decider
    branch:
      left: left
      right: right
    outputs:
      decision: { path: decision.md }
  - id: left
    skill: worker
    next: merge
    outputs: {}
  - id: right
    skill: worker
    next: merge
    outputs: {}
  - id: merge
    skill: merger
    inputs:
      decision: \${nodes.decide.outputs.decision}
`;
