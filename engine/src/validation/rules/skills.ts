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

/** 每个节点 skill_dependencies 声明的外部技能都能被宿主解析；不检查其文档契约。 */
export function externalSkillsExist(
  resolveExternalSkill: (skill: string) => string | undefined,
): WorkflowCheck {
  return {
    stage: CheckStage.SEMANTICS,
    run(workflow) {
      const diagnostics: Diagnostic[] = [];
      workflow.nodes.forEach((node, index) => {
        node.skill_dependencies.forEach((name, useIndex) => {
          if (resolveExternalSkill(name) !== undefined) return;
          diagnostics.push(
            DiagnosticResult.error(
              DiagnosticCode.MISSING_EXTERNAL_SKILL,
              `Node "${node.id}" references missing external skill "${name}"`,
              { node_id: node.id, path: `${nodePath(index)}.skill_dependencies[${useIndex}]` },
            ),
          );
        });
      });
      return diagnostics;
    },
  };
}
