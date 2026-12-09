import type { WorkflowCheck } from "./check.ts";
import { graphChecks } from "./graph.ts";
import { boundedLoops } from "./loops.ts";
import { validReferences } from "./references.ts";
import { skillsExist } from "./skills.ts";

/**
 * 工作流定义的校验规则。结构校验（schema）由 inspectWorkflow 固定先执行，不在规则列表中；
 * 其余规则按场景组合：
 *
 * | 场景 | 组合 |
 * | --- | --- |
 * | 读 run 快照 | 无（只做结构解析） |
 * | start | startChecks + workflowIdMatches（loadWorkflow 自动追加） |
 * | lint / bundle 安装 | conventions 层的 authoringChecks |
 */

export {
  CheckStage,
  type Diagnostic,
  DiagnosticResult,
  type DiagnosticSeverity,
  type WorkflowCheck,
  hasError,
  nodePath,
  runChecks,
} from "./check.ts";
export {
  distinctBranchTargets,
  graphChecks,
  knownEdgeTargets,
  nodesCanEnd,
  reachableNodes,
  uniqueNodeIds,
} from "./graph.ts";
export { boundedLoops } from "./loops.ts";
export { validReferences } from "./references.ts";
export { skillsExist } from "./skills.ts";
export { workflowIdMatches } from "./source.ts";

export interface StartCheckOptions {
  /** 宿主提供的执行者存在性检查；不提供时跳过。 */
  skillExists?: ((skill: string) => boolean) | undefined;
}

/** 能运行的最低要求：图完整、引用可解析、循环有界（warning）、执行者存在。 */
export function startChecks(options: StartCheckOptions = {}): WorkflowCheck[] {
  return [
    ...graphChecks,
    validReferences,
    boundedLoops,
    ...(options.skillExists ? [skillsExist(options.skillExists)] : []),
  ];
}
