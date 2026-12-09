import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { authoringChecks } from "../../conventions/index.ts";
import { inspectWorkflowText } from "../../definition/source.ts";
import type {
  EngineEnv,
  LintInput,
  WorkflowLintProblem,
  WorkflowLintResult,
} from "../../protocol/commands.ts";

/**
 * 只读校验工作流文本；不创建 run，也不写任何文件。
 * 使用 authoringChecks：在 start 的规则之上加命名约定，提供草稿技能目录时再检查其中技能的文档契约。
 */
export async function lintWorkflow(
  env: EngineEnv,
  input: LintInput,
): Promise<WorkflowLintResult> {
  let text: string;
  try {
    text = await readFile(input.workflowPath, "utf8");
  } catch (error) {
    return {
      ok: false,
      workflow_id: null,
      problems: [
        {
          code: "workflow_unreadable",
          severity: "error",
          path: input.workflowPath,
          message: error instanceof Error ? error.message : String(error),
        },
      ],
    };
  }

  const draftsRoot = input.skillsDir === undefined ? undefined : path.resolve(input.skillsDir);
  const inspection = inspectWorkflowText(
    text,
    authoringChecks({
      skillExists: lintSkillExists(env, draftsRoot),
      readSkill: draftsRoot === undefined ? undefined : (skill) => readDraftSkill(draftsRoot, skill),
    }),
  );
  const problems: WorkflowLintProblem[] = inspection.diagnostics.map((diagnostic) => ({
    code: diagnostic.code,
    severity: diagnostic.severity,
    message: diagnostic.message,
    ...(diagnostic.node_id === undefined ? {} : { node_id: diagnostic.node_id }),
    ...(diagnostic.path === undefined ? {} : { path: diagnostic.path }),
  }));

  return {
    ok: inspection.success,
    workflow_id: inspection.success ? inspection.workflow.id : null,
    problems,
  };
}

/**
 * 草稿技能优先从 `--skills` 目录读取，再回退到宿主安装；
 * 未提供草稿目录时只检查宿主。
 */
function lintSkillExists(
  env: EngineEnv,
  draftsRoot: string | undefined,
): ((skill: string) => boolean) | undefined {
  if (draftsRoot === undefined) return env.skillExists;
  return (skill) => draftSkillFile(draftsRoot, skill) !== undefined || env.skillExists?.(skill) === true;
}

/** 只检查草稿目录中的技能文档；复用的已安装技能不在本次编排范围内。 */
function readDraftSkill(draftsRoot: string, skill: string): string | undefined {
  const file = draftSkillFile(draftsRoot, skill);
  return file === undefined ? undefined : readFileSync(file, "utf8");
}

/** skill 来自待校验的 YAML，不可信：只接受单段目录名，避免读到草稿目录之外。 */
function draftSkillFile(draftsRoot: string, skill: string): string | undefined {
  if (skill !== path.basename(skill) || skill === "." || skill === "..") return undefined;
  const file = path.join(draftsRoot, skill, "SKILL.md");
  return existsSync(file) ? file : undefined;
}
