/**
 * 工作流能否运行的单条规则：图、引用、循环、技能存在、id 与文件名。
 * 结构校验（schema）由 inspectWorkflow 固定先执行，不在规则中；
 * 规则的形状与执行器在 definition/check.ts；规则按场景组合在 validation/scenarios.ts，本目录不定义组合。
 * 本目录不依赖 validation/conventions：engine 能否运行与宿主约定无关。
 */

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
export { externalSkillsExist, skillsExist } from "./skills.ts";
export { workflowIdMatches } from "./workflow-id.ts";
