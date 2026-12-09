import YAML from "yaml";
import { z } from "zod";
import { EngineError, ErrorCode } from "../protocol/errors.ts";
import { type Workflow, workflowSchema } from "./schema.ts";
import {
  type Diagnostic,
  DiagnosticCode,
  DiagnosticResult,
  type WorkflowCheck,
  hasError,
  runChecks,
} from "./checks/index.ts";

/**
 * 工作流定义的校验入口：结构校验固定先执行，再执行调用方给出的规则组合（见 validation/scenarios.ts）。
 * 只返回诊断或抛出 WORKFLOW_INVALID，不读写任何文件。
 */

/** 一份定义的校验结果：success 表示没有 error 可以运行；diagnostics 始终带上（success 时只剩 warning）。 */
export type Inspection =
  | { success: true; workflow: Workflow; diagnostics: Diagnostic[] }
  | { success: false; diagnostics: Diagnostic[] };

/** 校验 YAML 文本：YAML 语法与结构，再执行给定规则。 */
export function inspectWorkflowText(text: string, checks: readonly WorkflowCheck[]): Inspection {
  let document: unknown;
  try {
    document = YAML.parse(text);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { success: false, diagnostics: [structureError(message)] };
  }
  return inspectWorkflow(document, checks);
}

/**
 * 校验已解析的文档：结构校验固定先执行；结构有问题时只返回结构问题，
 * 因为字段缺失会让后续每条规则都报错。checks 为空即只做结构解析。
 */
export function inspectWorkflow(document: unknown, checks: readonly WorkflowCheck[]): Inspection {
  const parsed = workflowSchema.safeParse(document);
  if (!parsed.success) {
    return {
      success: false,
      diagnostics: parsed.error.issues.map((issue) =>
        structureError(issue.message, z.core.toDotPath(issue.path)),
      ),
    };
  }
  const diagnostics = runChecks(parsed.data, checks);
  return hasError(diagnostics)
    ? { success: false, diagnostics }
    : { success: true, workflow: parsed.data, diagnostics };
}

/**
 * inspectWorkflow 的抛错版本：失败统一为 WORKFLOW_INVALID，消息带上来源。
 * 只适用于已解析好的文档；YAML 文本走 inspectWorkflowText。
 */
export function parseWorkflow(
  document: unknown,
  origin: string,
  checks: readonly WorkflowCheck[],
): Workflow {
  const inspection = inspectWorkflow(document, checks);
  if (!inspection.success) throw invalidWorkflow(origin, inspection.diagnostics);
  return inspection.workflow;
}

/** 只把 error 压成一条 WORKFLOW_INVALID；warning 不阻断，也不混进错误消息。 */
export function invalidWorkflow(origin: string, diagnostics: readonly Diagnostic[]): EngineError {
  const lines = diagnostics
    .filter((diagnostic) => diagnostic.severity === "error")
    .map((diagnostic) => formatDiagnostic(diagnostic));
  const body = lines.length === 1 ? (lines[0] ?? "") : lines.map((line) => `✖ ${line}`).join("\n");
  return new EngineError(ErrorCode.WORKFLOW_INVALID, `${origin}: ${body}`);
}

/** 结构问题的消息来自 zod，不含字段名，需要带上路径才能定位。 */
export function formatDiagnostic(diagnostic: Diagnostic): string {
  return diagnostic.code === DiagnosticCode.INVALID_STRUCTURE && diagnostic.path
    ? `${diagnostic.message} → at ${diagnostic.path}`
    : diagnostic.message;
}

function structureError(message: string, path?: string): Diagnostic {
  return DiagnosticResult.error(DiagnosticCode.INVALID_STRUCTURE, message, path ? { path } : {});
}
