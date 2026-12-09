/**
 * 宿主与技能约定的单条规则：命名规则与 SKILL.md 契约。
 * 不影响 engine 能否运行一个工作流，所以 start 不使用；按场景组合在 validation/scenarios.ts。
 * definition 与 validation/rules 都不依赖本目录。
 */

export {
  DRIVER_SKILL,
  RESERVED_SKILL_NAMES,
  RESERVED_WORKFLOW_IDS,
  SKILL_NAME,
  reservedNames,
  skillNamePattern,
} from "./naming.ts";
export {
  type SkillDocExpectation,
  type SkillDocIssue,
  inspectSkillDoc,
  skillDocs,
} from "./skill-doc.ts";
