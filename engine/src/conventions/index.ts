import { type WorkflowCheck, startChecks } from "../definition/checks/index.ts";
import { reservedNames, skillNamePattern } from "./naming.ts";
import { skillDocs } from "./skill-doc.ts";

/**
 * 宿主与技能约定：命名规则与 SKILL.md 契约。
 * 不影响 engine 能否运行一个工作流，所以 start 不使用；编排（lint）与 bundle 安装用 authoringChecks。
 * definition 层不依赖本层；需要的调用方显式引入。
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

export interface AuthoringCheckOptions {
  /** 技能存在性：草稿目录、bundle 或已安装范围，由调用方决定。 */
  skillExists?: ((skill: string) => boolean) | undefined;
  /** 读取需要检查文档契约的技能；返回 undefined 表示跳过该技能。不提供时不检查文档。 */
  readSkill?: ((skill: string) => string | undefined) | undefined;
}

/** 编排产物与待安装 bundle 的完整校验：startChecks + 命名约定 + 技能文档契约。 */
export function authoringChecks(options: AuthoringCheckOptions = {}): WorkflowCheck[] {
  return [
    ...startChecks({ skillExists: options.skillExists }),
    skillNamePattern,
    reservedNames,
    ...(options.readSkill ? [skillDocs(options.readSkill)] : []),
  ];
}
