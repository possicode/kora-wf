import type { Workflow } from "../schema.ts";

/**
 * 工作流校验的统一形状：每条规则是一个 WorkflowCheck，只读已通过结构校验的工作流，返回诊断。
 * 规则需要的外部能力（技能是否存在、技能文档内容、期望的文件名）由工厂函数在构造时捕获，
 * 规则本身保持纯函数；调用方按场景挑选规则组合，交给 runChecks 执行。
 */

export type DiagnosticSeverity = "error" | "warning";

export interface Diagnostic {
  code: string;
  severity: DiagnosticSeverity;
  /** 出问题的节点 id；工作流级问题没有。 */
  node_id?: string;
  /** 字段级位置，如 `nodes[2].inputs.solution`。 */
  path?: string;
  message: string;
}

/**
 * 执行阶段：前一阶段有 error 时不再执行后续阶段，避免图有缺口时连带报出噪音。
 * - SHAPE：节点与出边本身（id 唯一、目标存在、分支形态）；
 * - CONNECTIVITY：整张图（入口可达、能到终点），依赖 SHAPE 无误；
 * - SEMANTICS：引用、循环、技能与约定，依赖图完整。
 */
export enum CheckStage {
  SHAPE = 1,
  CONNECTIVITY = 2,
  SEMANTICS = 3,
}

export interface WorkflowCheck {
  readonly stage: CheckStage;
  run(workflow: Workflow): Diagnostic[];
}

/** 按阶段执行规则，一次收集同一阶段的全部诊断；某阶段出现 error 即停止。 */
export function runChecks(workflow: Workflow, checks: readonly WorkflowCheck[]): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const stages = [...new Set(checks.map((check) => check.stage))].sort((a, b) => a - b);
  for (const stage of stages) {
    for (const check of checks) {
      if (check.stage === stage) diagnostics.push(...check.run(workflow));
    }
    if (hasError(diagnostics)) break;
  }
  return diagnostics;
}

export function hasError(diagnostics: readonly Diagnostic[]): boolean {
  return diagnostics.some((diagnostic) => diagnostic.severity === "error");
}

/** 诊断构造：规则统一经此产出 Diagnostic，severity 由方法名决定。 */
export class DiagnosticResult {
  /** 阻断：含 error 的工作流不可运行。 */
  static error(code: string, message: string, extra: Partial<Diagnostic> = {}): Diagnostic {
    return { code, severity: "error", message, ...extra };
  }

  /** 提示：不阻断，lint 原样展示。 */
  static warning(code: string, message: string, extra: Partial<Diagnostic> = {}): Diagnostic {
    return { code, severity: "warning", message, ...extra };
  }
}

export function nodePath(index: number): string {
  return `nodes[${index}]`;
}
