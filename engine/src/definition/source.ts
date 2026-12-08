import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { z } from "zod";
import type { WorkflowSummary } from "../protocol/commands.ts";
import { EngineError, ErrorCode } from "../protocol/errors.ts";
import { WORKFLOW_NAME, type Workflow, workflowSchema, workflowSummarySchema } from "./schema.ts";
import { type Diagnostic, type ValidateOptions, checkWorkflow, hasError } from "./validate.ts";

/**
 * 工作流的来源：工作流目录中的 YAML，以及 run 内的工作流快照。
 * 这是「工作流定义」的校验入口：全部校验汇聚到 inspectWorkflow / parseWorkflow 两处。
 */

export interface LoadedWorkflow {
  workflow: Workflow;
  /** 工作流文件的绝对路径。 */
  source: string;
}

/** 一份定义的校验结果：success 表示没有 error 可以运行；diagnostics 始终带上（success 时只剩 warning）。 */
export type Inspection =
  | { success: true; workflow: Workflow; diagnostics: Diagnostic[] }
  | { success: false; diagnostics: Diagnostic[] };

/** 列出全部可用工作流；单个文件解析失败时跳过，不阻断清单。 */
export async function listWorkflows(dir: string): Promise<WorkflowSummary[]> {
  const summaries: WorkflowSummary[] = [];
  for (const name of await workflowNames(dir)) {
    const summary = await readSummary(path.join(dir, `${name}.yaml`), name);
    if (summary) summaries.push(summary);
  }
  return summaries;
}

/** 按名称查找、解析并完整校验工作流；失败时抛出聚合后的错误。 */
export async function loadWorkflow(
  dir: string,
  name: string,
  options: ValidateOptions = {},
): Promise<LoadedWorkflow> {
  if (!WORKFLOW_NAME.test(name)) {
    throw new EngineError(ErrorCode.INVALID_INPUT, `Invalid workflow name: ${name}`);
  }
  const source = path.join(dir, `${name}.yaml`);
  if (!existsSync(source)) {
    throw new EngineError(ErrorCode.NOT_FOUND, `Workflow "${name}" not found in: ${dir}`);
  }

  const text = await readFile(source, "utf8");
  const inspection = inspectWorkflowText(text, options);
  if (!inspection.success) throw invalidWorkflow(source, inspection.diagnostics);

  if (inspection.workflow.id !== name) {
    throw new EngineError(
      ErrorCode.WORKFLOW_INVALID,
      `${source}: workflow id "${inspection.workflow.id}" does not match file name "${name}"`,
    );
  }
  return { workflow: inspection.workflow, source };
}

/** 校验 YAML 文本：结构、图、引用、循环、技能存在性一次收集。 */
export function inspectWorkflowText(text: string, options: ValidateOptions = {}): Inspection {
  let document: unknown;
  try {
    document = YAML.parse(text);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { success: false, diagnostics: [structureError(message)] };
  }
  return inspectWorkflow(document, options);
}

/**
 * 校验已解析的文档；board 等读者若要校验未落盘的草稿，从这里进。
 * 结构问题不并入图校验：字段缺失会让后续每一步都报错，此时只返回结构问题。
 */
export function inspectWorkflow(document: unknown, options: ValidateOptions = {}): Inspection {
  const parsed = workflowSchema.safeParse(document);
  if (!parsed.success) {
    return {
      success: false,
      diagnostics: parsed.error.issues.map((issue) =>
        structureError(issue.message, z.core.toDotPath(issue.path)),
      ),
    };
  }
  const diagnostics = checkWorkflow(parsed.data, options);
  return hasError(diagnostics)
    ? { success: false, diagnostics }
    : { success: true, workflow: parsed.data, diagnostics };
}

/**
 * 结构校验 + 图与引用校验；失败统一为 WORKFLOW_INVALID，消息带上来源。
 * 只适用于已解析好的文档（快照）；YAML 文本走 inspectWorkflowText。
 */
export function parseWorkflow(
  document: unknown,
  origin: string,
  options: ValidateOptions = {},
): Workflow {
  const inspection = inspectWorkflow(document, options);
  if (!inspection.success) throw invalidWorkflow(origin, inspection.diagnostics);
  return inspection.workflow;
}

/** start 时写入快照；之后的命令只读快照，不再依赖工作流目录。 */
export async function writeWorkflowSnapshot(file: string, workflow: Workflow): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(workflow, null, 2)}\n`, "utf8");
}

/**
 * 快照由 engine 自己写出，加载期已校验过；这里不传 skillExists：
 * 技能可能在其后被卸载，那是派发时的运行期问题，不该让整个 run 变成 corrupted。
 */
export async function readWorkflowSnapshot(file: string): Promise<Workflow> {
  try {
    return parseWorkflow(JSON.parse(await readFile(file, "utf8")), file);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new EngineError(ErrorCode.RUN_CORRUPTED, `Workflow snapshot is unusable: ${message}`);
  }
}

/** 只把 error 压成一条 WORKFLOW_INVALID；warning 不阻断，也不混进错误消息。 */
function invalidWorkflow(origin: string, diagnostics: readonly Diagnostic[]): EngineError {
  const lines = diagnostics
    .filter((diagnostic) => diagnostic.severity === "error")
    .map((diagnostic) => formatDiagnostic(diagnostic));
  const body = lines.length === 1 ? (lines[0] ?? "") : lines.map((line) => `✖ ${line}`).join("\n");
  return new EngineError(ErrorCode.WORKFLOW_INVALID, `${origin}: ${body}`);
}

/** 结构问题的消息来自 zod，不含字段名，需要带上路径才能定位。 */
export function formatDiagnostic(diagnostic: Diagnostic): string {
  return diagnostic.code === STRUCTURE && diagnostic.path
    ? `${diagnostic.message} → at ${diagnostic.path}`
    : diagnostic.message;
}

const STRUCTURE = "invalid_structure";

function structureError(message: string, path?: string): Diagnostic {
  return { code: STRUCTURE, severity: "error", message, ...(path ? { path } : {}) };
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
