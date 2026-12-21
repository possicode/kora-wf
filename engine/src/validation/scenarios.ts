import type { WorkflowCheck } from "../definition/check.ts";
import { reservedNames, skillDocs, skillNamePattern } from "./conventions/index.ts";
import {
  boundedLoops,
  externalSkillsExist,
  graphChecks,
  skillsExist,
  validReferences,
  workflowIdMatches,
} from "./rules/index.ts";

/**
 * 工作流校验的全部场景。每个入口只调用这里的一个函数；想知道某个入口校验了什么，只看这个文件。
 * 结构校验（YAML 语法与 workflow schema）由 inspectWorkflow 固定先执行，不在规则列表中。
 * 单条规则定义在 rules/（能否运行）与 conventions/（命名与技能文档约定）。
 *
 * | 场景        | 函数           | 调用方                                                      |
 * | ----------- | -------------- | ----------------------------------------------------------- |
 * | start       | startChecks    | orchestration/commands/start.ts                             |
 * | 读快照      | snapshotChecks | orchestration/run.ts（continue / advance / answer / retry） |
 * | lint        | bundleChecks   | cli/src/lint/definition.ts                                  |
 * | bundle 安装 | bundleChecks   | cli/src/install/installer.ts                                |
 *
 * lint 与 bundle 安装共用 `bundleChecks`（规则本体是 `lintChecks`），区别只在宿主能力的来源。
 *
 * | 规则                       | start | snapshot | lint | bundle |
 * | -------------------------- | ----- | -------- | ---- | ------ |
 * | 图 / 引用 / 循环           | ✓     |          | ✓    | ✓      |
 * | 技能存在（需 skillExists） | ✓     |          | ✓    | ✓      |
 * | 外部技能存在（需 resolveExternalSkill） | ✓ |  | ✓ | ✓ |
 * | id = 文件名                | ✓     |          |      |        |
 * | 命名约定                   |       |          | ✓    | ✓      |
 * | 技能文档（需 readSkill）   |       |          | ✓    | ✓      |
 *
 * 「需 xxx」的规则只在调用方提供该能力时执行。技能文档的检查范围：lint 只查草稿技能，bundle 只查 bundle 内技能。
 */

/** 节点执行者是否存在；由宿主判断，engine 只把 skill 当作不透明名称。 */
type SkillExists = (skill: string) => boolean;

/** 把节点 skill_dependencies 的外部技能解析为技能目录路径；不存在返回 undefined。 */
type ResolveExternalSkill = (skill: string) => string | undefined;

/** 读取需要检查文档契约的技能；返回 undefined 表示跳过该技能。 */
type ReadSkill = (skill: string) => string | undefined;

export interface StartCheckOptions {
  /** 按名称加载的工作流名，即文件名；要求与工作流 id 一致。 */
  name: string;
  skillExists?: SkillExists | undefined;
  resolveExternalSkill?: ResolveExternalSkill | undefined;
}

/**
 * start：能运行的最低要求。不检查命名约定，手写的非 `kw-` 工作流仍可运行。
 * 图有缺口时 runChecks 在前一阶段停止，后续规则不会报出连带噪音。
 */
export function startChecks({
  name,
  skillExists,
  resolveExternalSkill,
}: StartCheckOptions): WorkflowCheck[] {
  return [
    ...graphChecks,
    validReferences,
    boundedLoops,
    ...(skillExists ? [skillsExist(skillExists)] : []),
    ...(resolveExternalSkill ? [externalSkillsExist(resolveExternalSkill)] : []),
    workflowIdMatches(name),
  ];
}

/**
 * 读 run 快照：只做结构校验。快照是 start 校验后写出的；
 * 规则随引擎升级变化、技能被卸载，都不该让进行中的 run 变成 run_corrupted。
 * 时间线与快照的一致性由 loadRun 另行检查。
 */
export const snapshotChecks: readonly WorkflowCheck[] = [];

export interface LintCheckOptions {
  /** 草稿目录优先，再回退到宿主安装。 */
  skillExists?: SkillExists | undefined;
  resolveExternalSkill?: ResolveExternalSkill | undefined;
  /** 只读草稿目录中的技能；未随草稿提供的已安装技能不在本次检查范围内。 */
  readSkill?: ReadSkill | undefined;
}

/**
 * lint 与 bundle 安装共用的规则：start 的运行规则加命名约定与技能文档契约，由 `bundleChecks` 复用。
 * 不检查 id 与文件名：草稿文件名不一定对应 id。
 */
export function lintChecks({
  skillExists,
  resolveExternalSkill,
  readSkill,
}: LintCheckOptions): WorkflowCheck[] {
  return [
    ...graphChecks,
    validReferences,
    boundedLoops,
    ...(skillExists ? [skillsExist(skillExists)] : []),
    ...(resolveExternalSkill ? [externalSkillsExist(resolveExternalSkill)] : []),
    skillNamePattern,
    reservedNames,
    ...(readSkill ? [skillDocs(readSkill)] : []),
  ];
}

export interface BundleCheckOptions {
  /** bundle 内技能，或目标范围内已安装的技能。 */
  skillExists?: SkillExists | undefined;
  /** 解析节点 skill_dependencies 的外部技能；pack 与 bundle 安装只认 bundle 的 external/。 */
  resolveExternalSkill?: ResolveExternalSkill | undefined;
  /** 只读 bundle 内技能；目标范围内已安装的技能不检查文档。 */
  readSkill?: ReadSkill | undefined;
}

/**
 * bundle 安装：规则与 lint 相同，区别只在宿主能力的来源（见 BundleCheckOptions）。
 * 不检查 id 与文件名：bundle 的文件名固定为 workflow.yaml。
 */
export function bundleChecks(options: BundleCheckOptions): WorkflowCheck[] {
  return lintChecks(options);
}
