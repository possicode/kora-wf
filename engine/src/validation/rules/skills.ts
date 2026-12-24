import {
  CheckStage,
  type Diagnostic,
  DiagnosticCode,
  DiagnosticResult,
  type WorkflowCheck,
  nodePath,
} from "../../definition/check.ts";

/** 每个节点的执行者都存在；存在性由宿主判断，engine 只把 skill 当作不透明名称。 */
export function skillsExist(skillExists: (skill: string) => boolean): WorkflowCheck {
  return {
    stage: CheckStage.SEMANTICS,
    run(workflow) {
      return workflow.nodes
        .map((node, index) => ({ node, index }))
        .filter(({ node }) => !skillExists(node.skill))
        .map(({ node, index }) =>
          DiagnosticResult.error(
            DiagnosticCode.MISSING_SKILL,
            `Node "${node.id}" references missing skill "${node.skill}"`,
            { node_id: node.id, path: `${nodePath(index)}.skill` },
          ),
        );
    },
  };
}
