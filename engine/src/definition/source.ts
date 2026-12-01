import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { z } from "zod";
import type { WorkflowSummary } from "../protocol/commands.js";
import { EngineError, ErrorCode } from "../protocol/errors.js";
import { WORKFLOW_NAME, type Workflow, workflowSchema, workflowSummarySchema } from "./schema.js";
import { validateWorkflow } from "./validate.js";

/**
 * 工作流的来源：按搜索路径查找 YAML，以及 run 内的工作流快照。
 * 同名工作流取第一个目录中的那份。
 */

export interface LoadedWorkflow {
  workflow: Workflow;
  /** 工作流文件的绝对路径。 */
  source: string;
}

/** 列出全部可用工作流；单个文件解析失败时跳过，不阻断清单。 */
export async function listWorkflows(dirs: readonly string[]): Promise<WorkflowSummary[]> {
  const summaries = new Map<string, WorkflowSummary>();
  for (const dir of dirs) {
    for (const name of await workflowNames(dir)) {
      if (summaries.has(name)) continue;
      const summary = await readSummary(path.join(dir, `${name}.yaml`), name);
      if (summary) summaries.set(name, summary);
    }
  }
  return [...summaries.values()].sort((a, b) => a.id.localeCompare(b.id));
}

/** 按名称查找、解析并完整校验工作流。 */
export async function loadWorkflow(
  dirs: readonly string[],
  name: string,
): Promise<LoadedWorkflow> {
  if (!WORKFLOW_NAME.test(name)) {
    throw new EngineError(ErrorCode.INVALID_INPUT, `Invalid workflow name: ${name}`);
  }
  const source = dirs.map((dir) => path.join(dir, `${name}.yaml`)).find((file) => existsSync(file));
  if (!source) {
    throw new EngineError(
      ErrorCode.NOT_FOUND,
      `Workflow "${name}" not found in: ${dirs.join(", ")}`,
    );
  }

  const workflow = parseWorkflow(parseYamlDocument(await readFile(source, "utf8"), source), source);
  if (workflow.id !== name) {
    throw new EngineError(
      ErrorCode.WORKFLOW_INVALID,
      `${source}: workflow id "${workflow.id}" does not match file name "${name}"`,
    );
  }
  return { workflow, source };
}

/** 结构校验 + 图与引用校验；失败统一为 WORKFLOW_INVALID，消息带上来源。 */
export function parseWorkflow(document: unknown, origin: string): Workflow {
  const result = workflowSchema.safeParse(document);
  if (!result.success) {
    throw new EngineError(ErrorCode.WORKFLOW_INVALID, `${origin}: ${z.prettifyError(result.error)}`);
  }
  try {
    validateWorkflow(result.data);
  } catch (error) {
    if (error instanceof EngineError) {
      throw new EngineError(error.code, `${origin}: ${error.message}`);
    }
    throw error;
  }
  return result.data;
}

/** start 时写入快照；之后的命令只读快照，不再依赖工作流目录。 */
export async function writeWorkflowSnapshot(file: string, workflow: Workflow): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(workflow, null, 2)}\n`, "utf8");
}

export async function readWorkflowSnapshot(file: string): Promise<Workflow> {
  try {
    return parseWorkflow(JSON.parse(await readFile(file, "utf8")), file);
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

function parseYamlDocument(text: string, origin: string): unknown {
  try {
    return YAML.parse(text);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new EngineError(ErrorCode.WORKFLOW_INVALID, `${origin}: ${message}`);
  }
}
