import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import {
  type Diagnostic,
  EXTERNAL_SKILL_NAME,
  RESERVED_SKILL_NAMES,
  SKILL_NAME,
  formatDiagnostic,
} from "@possicode/kora-wf-engine";
import { lstatOrUndefined } from "../shared/fs.ts";

export const EXTERNAL_LOCK_FILE = "external.lock.json";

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

export interface ExternalLock {
  schema_version: 1;
  skills: Record<string, { digest: string }>;
}

/** 读取 `external.lock.json`；文件不存在返回 undefined，存在但格式错误直接报错。 */
export async function readExternalLock(bundleRoot: string): Promise<ExternalLock | undefined> {
  const file = path.join(bundleRoot, EXTERNAL_LOCK_FILE);
  const stats = await lstatOrUndefined(file);
  if (!stats) return undefined;
  if (!stats.isFile()) throw new Error(`${EXTERNAL_LOCK_FILE} 不是普通文件：${file}`);

  let document: unknown;
  try {
    document = JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    throw new Error(`${EXTERNAL_LOCK_FILE} 无法解析：${error instanceof Error ? error.message : String(error)}`);
  }
  return parseExternalLock(document, file);
}

function parseExternalLock(document: unknown, file: string): ExternalLock {
  if (typeof document !== "object" || document === null || Array.isArray(document)) {
    throw new Error(`${EXTERNAL_LOCK_FILE} 必须是对象：${file}`);
  }
  const record = document as Record<string, unknown>;
  if (record.schema_version !== 1) {
    throw new Error(`${EXTERNAL_LOCK_FILE} 的 schema_version 必须为 1：${file}`);
  }
  if (typeof record.skills !== "object" || record.skills === null || Array.isArray(record.skills)) {
    throw new Error(`${EXTERNAL_LOCK_FILE} 缺少 skills 对象：${file}`);
  }
  const skills: Record<string, { digest: string }> = {};
  for (const [name, value] of Object.entries(record.skills as Record<string, unknown>)) {
    if (!EXTERNAL_SKILL_NAME.test(name)) {
      throw new Error(`${EXTERNAL_LOCK_FILE} 中外部技能名非法：${name}`);
    }
    if (
      typeof value !== "object" ||
      value === null ||
      typeof (value as Record<string, unknown>).digest !== "string"
    ) {
      throw new Error(`${EXTERNAL_LOCK_FILE} 中技能 "${name}" 缺少 digest`);
    }
    skills[name] = { digest: (value as { digest: string }).digest };
  }
  return { schema_version: 1, skills };
}
