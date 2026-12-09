import { CheckStage, DiagnosticCode, DiagnosticResult, type WorkflowCheck } from "../../definition/check.ts";

/** 工作流 id 与来源文件名一致；按名称从工作流目录加载时使用。 */
export function workflowIdMatches(name: string): WorkflowCheck {
  return {
    stage: CheckStage.SEMANTICS,
    run(workflow) {
      if (workflow.id === name) return [];
      return [
        DiagnosticResult.error(
          DiagnosticCode.WORKFLOW_ID_MISMATCH,
          `workflow id "${workflow.id}" does not match file name "${name}"`,
          { path: "id" },
        ),
      ];
    },
  };
}
