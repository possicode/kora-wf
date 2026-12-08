import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { inspectWorkflowText } from "../../definition/source.ts";
import type {
  EngineEnv,
  LintInput,
  WorkflowLintProblem,
  WorkflowLintResult,
} from "../../protocol/commands.ts";

/** 只读校验工作流文本；不创建 run，也不写任何文件。 */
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

  const skillExists = lintSkillExists(env, input.skillsDir);
  const inspection = inspectWorkflowText(
    text,
    skillExists === undefined ? {} : { skillExists },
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
  skillsDir: string | undefined,
): ((skill: string) => boolean) | undefined {
  if (skillsDir === undefined) return env.skillExists;
  const root = path.resolve(skillsDir);
  return (skill) =>
    existsSync(path.join(root, skill, "SKILL.md")) || env.skillExists?.(skill) === true;
}
