import { readdir } from "node:fs/promises";
import path from "node:path";
import {
  type Diagnostic,
  EXTERNAL_SKILL_NAME,
  RESERVED_SKILL_NAMES,
  SKILL_NAME,
  formatDiagnostic,
} from "@possicode/kora-wf-engine";
import { lstatOrUndefined } from "../shared/fs.ts";

/** bundle 的 workflow.yaml 校验失败：只列出 error，warning 不阻断。 */
export function bundleWorkflowError(
  origin: string,
  diagnostics: readonly Diagnostic[],
): Error {
  const errors = diagnostics.filter((diagnostic) => diagnostic.severity === "error");
  const messages = errors.map((diagnostic) => formatDiagnostic(diagnostic));
  return new Error(
    `workflow.yaml 无效：${origin}\n${messages.map((line) => `- ${line}`).join("\n")}`,
  );
}

/**
 * 读取 bundle 的 `skills/` 目录。bundle 只由 `workflow.yaml`、自有技能目录与可选
 * `external/` 外部技能快照组成，这里只做目录结构校验；workflow 与技能文档的契约
 * 由调用方交给 engine 校验。
 */
export async function readBundleSkills(bundleRoot: string): Promise<string[]> {
  const skillsRoot = path.join(bundleRoot, "skills");
  const stats = await lstatOrUndefined(skillsRoot);
  if (!stats) return [];
  if (!stats.isDirectory()) throw new Error(`skills 不是目录：${skillsRoot}`);

  const entries = await readdir(skillsRoot, { withFileTypes: true });
  if (entries.length === 0) throw new Error(`skills 目录为空：${skillsRoot}`);
  const skills: string[] = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory()) {
      throw new Error(`skills 中只能包含技能目录：${entry.name}`);
    }
    const skillRoot = path.join(skillsRoot, entry.name);
    await validateSkillTree(skillRoot, entry.name);
    assertSafeSkillName(entry.name);
    skills.push(entry.name);
  }
  return skills;
}

async function validateSkillTree(skillRoot: string, skill: string): Promise<void> {
  const hasSkillFile = new Set<string>();
  await walkSkillTree(skillRoot, skillRoot, hasSkillFile);
  if (!hasSkillFile.has("SKILL.md")) {
    throw new Error(`技能目录不完整：${skill} 缺少 SKILL.md`);
  }
}

async function walkSkillTree(
  root: string,
  current: string,
  files: Set<string>,
): Promise<void> {
  for (const entry of await readdir(current, { withFileTypes: true })) {
    const entryPath = path.join(current, entry.name);
    if (entry.isDirectory()) {
      await walkSkillTree(root, entryPath, files);
    } else if (entry.isFile()) {
      files.add(path.relative(root, entryPath));
    } else {
      throw new Error(`技能目录包含不支持的链接或特殊文件：${entryPath}`);
    }
  }
}

/** bundle 的 skills/ 目录名会成为安装目录名，沿用 engine 的命名约定。 */
function assertSafeSkillName(skill: string): void {
  if (RESERVED_SKILL_NAMES.has(skill)) {
    throw new Error(`bundle 中技能名为保留名称，不能覆盖：${skill}`);
  }
  if (!SKILL_NAME.test(skill)) {
    throw new Error(`bundle 中技能名必须匹配 ${SKILL_NAME.source}：${skill}`);
  }
}

/** 读取 bundle 的 `external/` 外部技能快照；没有该目录时返回空数组。 */
export async function readBundleExternalSkills(bundleRoot: string): Promise<string[]> {
  const externalRoot = path.join(bundleRoot, "external");
  const stats = await lstatOrUndefined(externalRoot);
  if (!stats) return [];
  if (!stats.isDirectory()) throw new Error(`external 不是目录：${externalRoot}`);

  const entries = await readdir(externalRoot, { withFileTypes: true });
  if (entries.length === 0) throw new Error(`external 目录为空：${externalRoot}`);
  const skills: string[] = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory()) {
      throw new Error(`external 中只能包含技能目录：${entry.name}`);
    }
    const skillRoot = path.join(externalRoot, entry.name);
    await validateSkillTree(skillRoot, entry.name);
    assertExternalSkillName(entry.name);
    skills.push(entry.name);
  }
  return skills;
}

/** external/ 目录名保留外部技能原名，只校验安全名与保留名冲突。 */
function assertExternalSkillName(skill: string): void {
  if (RESERVED_SKILL_NAMES.has(skill)) {
    throw new Error(`bundle 中外部技能名为保留名称，不能覆盖：${skill}`);
  }
  if (!EXTERNAL_SKILL_NAME.test(skill)) {
    throw new Error(`bundle 中外部技能名必须匹配 ${EXTERNAL_SKILL_NAME.source}：${skill}`);
  }
}
