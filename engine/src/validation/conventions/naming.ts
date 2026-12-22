import {
  CheckStage,
  type Diagnostic,
  DiagnosticCode,
  DiagnosticResult,
  type WorkflowCheck,
  nodePath,
} from "../../definition/check.ts";

/**
 * 技能与工作流的命名约定。属于宿主与分发约定，不影响 engine 能否运行一个工作流：
 * start 不使用，只在编排（lint）与 bundle 安装时启用。
 */

/** 驱动技能名；节点技能不能使用。 */
export const DRIVER_SKILL = "kora-wf";

/** 除驱动技能外，技能名必须匹配。 */
export const SKILL_NAME = /^kw-[a-z][a-z0-9-]*$/;

/** 保留工作流 id（内置工作流），用户工作流不能占用。 */
export const RESERVED_WORKFLOW_IDS: ReadonlySet<string> = new Set(["orchestrate"]);

/**
 * 保留技能名：专属于驱动与 orchestrate 流程的技能（驱动技能、orchestrate 的编排节点、
 * 节点技能模板），用户工作流不能使用，bundle 也不能覆盖。
 * 这不是「全部内置技能」：其他内置技能名不加入此表。
 */
export const RESERVED_SKILL_NAMES: ReadonlySet<string> = new Set([
  DRIVER_SKILL,
  "kw-orchestrate-intake",
  "kw-orchestrate-review",
  "kw-orchestrate-design",
  "kw-orchestrate-generate",
  "kw-orchestrate-validate",
  "kw-orchestrate-install",
  "kw-orchestrate-debug",
  "kw-node-skill",
]);

/**
 * 每个节点的 skill 匹配 `^kw-[a-z][a-z0-9-]*$`，并以 `kw-<workflow id>-` 开头。
 * 前缀把技能绑定到所属 workflow，避免一个节点被多个工作流共用后改动互相牵连。
 * 驱动技能名交给 reservedNames 报告。
 */
export const skillNamePattern: WorkflowCheck = {
  stage: CheckStage.SEMANTICS,
  run(workflow) {
    const diagnostics: Diagnostic[] = [];
    const prefix = `kw-${workflow.id}-`;
    workflow.nodes.forEach((node, index) => {
      if (node.skill === DRIVER_SKILL) return;
      if (SKILL_NAME.test(node.skill) && node.skill.startsWith(prefix)) return;
      diagnostics.push(
        DiagnosticResult.error(
          DiagnosticCode.INVALID_SKILL_NAME,
          `Node "${node.id}" skill "${node.skill}" must match ${SKILL_NAME.source} and start with "${prefix}"`,
          { node_id: node.id, path: `${nodePath(index)}.skill` },
        ),
      );
    });
    return diagnostics;
  },
};

/** 不占用保留工作流 id，也不复用保留技能名。 */
export const reservedNames: WorkflowCheck = {
  stage: CheckStage.SEMANTICS,
  run(workflow) {
    const diagnostics: Diagnostic[] = [];
    if (RESERVED_WORKFLOW_IDS.has(workflow.id)) {
      diagnostics.push(
        DiagnosticResult.error(
          DiagnosticCode.RESERVED_WORKFLOW_ID,
          `Workflow id "${workflow.id}" is reserved`,
          { path: "id" },
        ),
      );
    }
    workflow.nodes.forEach((node, index) => {
      if (!RESERVED_SKILL_NAMES.has(node.skill)) return;
      diagnostics.push(
        DiagnosticResult.error(
          DiagnosticCode.RESERVED_SKILL_NAME,
          `Node "${node.id}" uses reserved skill "${node.skill}"`,
          { node_id: node.id, path: `${nodePath(index)}.skill` },
        ),
      );
    });
    workflow.nodes.forEach((node, index) => {
      node.skill_dependencies.forEach((name, useIndex) => {
        if (!RESERVED_SKILL_NAMES.has(name)) return;
        diagnostics.push(
          DiagnosticResult.error(
            DiagnosticCode.RESERVED_SKILL_NAME,
            `Node "${node.id}" uses reserved external skill "${name}"`,
            { node_id: node.id, path: `${nodePath(index)}.skill_dependencies[${useIndex}]` },
          ),
        );
      });
    });
    return diagnostics;
  },
};
