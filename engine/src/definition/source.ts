import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import type { WorkflowSummary } from "../protocol/commands.ts";
import { EngineError, ErrorCode } from "../protocol/errors.ts";
import { WORKFLOW_NAME, type Workflow, workflowSummarySchema } from "./schema.ts";
import type { WorkflowCheck } from "./checks/index.ts";
import { inspectWorkflowText, invalidWorkflow, parseWorkflow } from "./inspect.ts";

/**
 * 工作流的来源：工作流目录中的 YAML，以及 run 内的工作流快照。
 * 只负责读取与失败时的错误码；执行哪些规则由调用方传入（见 validation/scenarios.ts）。
 */

export interface LoadedWorkflow {
  workflow: Workflow;
  /** 工作流文件的绝对路径。 */
  source: string;
}

/** 列出全部可用工作流；单个文件解析失败时跳过，不阻断清单。 */
export async function listWorkflows(dir: string): Promise<WorkflowSummary[]> {
  const summaries: WorkflowSummary[] = [];
  for (const name of await workflowNames(dir)) {
    const summary = await readSummary(path.join(dir, `${name}.yaml`), name);
    if (summary) summaries.push(summary);
  }
  return summaries;
}

/** 按名称查找、解析并按给定规则校验工作流；失败时抛出聚合后的 WORKFLOW_INVALID。 */
export async function loadWorkflow(
  dir: string,
  name: string,
  checks: readonly WorkflowCheck[],
): Promise<LoadedWorkflow> {
  if (!WORKFLOW_NAME.test(name)) {
    throw new EngineError(ErrorCode.INVALID_INPUT, `Invalid workflow name: ${name}`);
  }
  const source = path.join(dir, `${name}.yaml`);
  if (!existsSync(source)) {
    throw new EngineError(ErrorCode.NOT_FOUND, `Workflow "${name}" not found in: ${dir}`);
  }

  const text = await readFile(source, "utf8");
  const inspection = inspectWorkflowText(text, checks);
  if (!inspection.success) throw invalidWorkflow(source, inspection.diagnostics);
  return { workflow: inspection.workflow, source };
}

/** start 时写入快照；之后的命令只读快照，不再依赖工作流目录。 */
export async function writeWorkflowSnapshot(file: string, workflow: Workflow): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(workflow, null, 2)}\n`, "utf8");
}

/** 读取 run 内的工作流快照并按给定规则校验；任何失败都视为 run 已损坏（RUN_CORRUPTED）。 */
export async function readWorkflowSnapshot(
  file: string,
  checks: readonly WorkflowCheck[],
): Promise<Workflow> {
  try {
    return parseWorkflow(JSON.parse(await readFile(file, "utf8")), file, checks);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new EngineError(ErrorCode.RUN_CORRUPTED, `Workflow snapshot is unusable: ${message}`);
  }
}

async function workflowNames(dir: string): Promise<string[]> {
  if (!existsSync(dir)) return [];
  return (await readdir(dir))
    .filter((file) => file.endsWith(".yaml"))
    .map((file) => file.slice(0, -".yaml".length))
    .filter((name) => WORKFLOW_NAME.test(name))
    .sort();
}

/** 清单只解析根字段；完整校验留给 inspectWorkflow，避免列表页为坏文件付出代价。 */
async function readSummary(file: string, name: string): Promise<WorkflowSummary | undefined> {
  try {
    const summary = workflowSummarySchema.parse(YAML.parse(await readFile(file, "utf8")));
    if (summary.id !== name) return undefined;
    return {
      id: summary.id,
      ...(summary.description ? { description: summary.description } : {}),
      params: summary.params,
      source: file,
    };
  } catch {
    return undefined;
  }
}
