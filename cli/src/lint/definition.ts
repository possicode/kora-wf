import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  type Diagnostic,
  DiagnosticCode,
  EXTERNAL_SKILL_NAME,
  bundleChecks,
  inspectWorkflowText,
} from "@possicode/kora-wf-engine";
import { isPlainName } from "../shared/skill-name.ts";

/**
 * 只读校验工作流定义：不创建 run，不写任何文件。
 *
 * 路径全部由调用方给出，不接受隐式的宿主环境：
 * - `workflowPath`：工作流 YAML 文件；
 * - `skillsDir`：草稿技能目录，技能是否存在与文档契约都查这里；
 * - `targetRoot`：技能安装根目录，技能位于 `<targetRoot>/.agents/skills`，只用于判断存在性。
 *
 * 规则组合复用引擎的 `bundleChecks`（与 `lintChecks` 同一套规则），CLI 只补充路径与输出规范。
 */
export interface LintOptions {
  workflowPath: string;
  skillsDir?: string;
  targetRoot?: string;
}

export interface LintResult {
  status: "succeeded" | "failed";
  workflow: string;
  workflow_id: string | null;
  skills: string | null;
  target: string;
  problems: Diagnostic[];
}

export async function lintDefinition({
  workflowPath,
  skillsDir,
  targetRoot,
}: LintOptions): Promise<LintResult> {
  const workflow = path.resolve(workflowPath);
  const skills = skillsDir === undefined ? null : path.resolve(skillsDir);
  const target = path.resolve(targetRoot ?? process.cwd());

  let text: string;
  try {
    text = await readFile(workflow, "utf8");
  } catch (error) {
    return {
      status: "failed",
      workflow,
      workflow_id: null,
      skills,
      target,
      problems: [
        {
          code: DiagnosticCode.WORKFLOW_UNREADABLE,
          severity: "error",
          path: workflow,
          message: error instanceof Error ? error.message : String(error),
        },
      ],
    };
  }

  const inspection = inspectWorkflowText(
    text,
    bundleChecks({
      skillExists: (skill) =>
        draftDoc(skills, skill) !== undefined || installedSkill(target, skill),
      resolveExternalSkill: (skill) => resolveExternalSkill(skills, target, skill),
      ...(skills === null ? {} : { readSkill: (skill) => draftDoc(skills, skill) }),
    }),
  );

  return {
    status: inspection.success ? "succeeded" : "failed",
    workflow,
    workflow_id: inspection.success ? inspection.workflow.id : null,
    skills,
    target,
    problems: inspection.diagnostics,
  };
}

/** 草稿技能的文档；已安装技能只作为存在性回退，不在本次检查范围内。 */
function draftDoc(skills: string | null, skill: string): string | undefined {
  if (skills === null || !isPlainName(skill)) return undefined;
  const file = path.join(skills, skill, "SKILL.md");
  return existsSync(file) ? readFileSync(file, "utf8") : undefined;
}

function installedSkill(target: string, skill: string): boolean {
  if (!isPlainName(skill)) return false;
  return existsSync(path.join(target, ".agents", "skills", skill, "SKILL.md"));
}

/**
 * 解析节点 skill_dependencies 的外部技能：草稿技能目录与目标 `.agents/skills`。
 * 外部技能不要求 kw- 命名，只要求安全目录名与 SKILL.md 存在。
 */
function resolveExternalSkill(
  skills: string | null,
  target: string,
  skill: string,
): string | undefined {
  if (!isPlainName(skill) || !EXTERNAL_SKILL_NAME.test(skill)) return undefined;
  const roots = [...(skills === null ? [] : [skills]), path.join(target, ".agents", "skills")];
  for (const root of roots) {
    const directory = path.join(root, skill);
    if (existsSync(path.join(directory, "SKILL.md"))) return directory;
  }
  return undefined;
}
