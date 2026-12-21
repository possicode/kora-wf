import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import {
  copyFile,
  cp,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  unlink,
} from "node:fs/promises";
import path from "node:path";
import { bundleChecks, inspectWorkflowText } from "@possicode/kora-wf-engine";

import {
  EXTERNAL_LOCK_FILE,
  bundleWorkflowError,
  readBundleExternalSkills,
  readBundleSkills,
  readExternalLock,
} from "../bundle/read.ts";
import { isNotFound, lstatOrUndefined } from "../shared/fs.ts";
import { digestSkillDirectory } from "../shared/skill-digest.ts";
import { isPlainName } from "../shared/skill-name.ts";

export type AssetMode = "merge" | "replace-directory" | "install-external";

export interface Asset {
  source: string;
  destination: string;
  mode?: AssetMode;
}

export interface InstallConflict {
  path: string;
  reason: string;
}

export interface InstallResult {
  sourceRoot: string;
  targetRoot: string;
  dryRun: boolean;
  createdDirectories: string[];
  createdFiles: string[];
  updatedFiles: string[];
  replacedDirectories: string[];
  reusedDirectories: string[];
  conflicts: InstallConflict[];
}

export interface InstallOptions {
  sourceRoot: string;
  targetRoot: string;
  dryRun?: boolean;
  /** 省略时安装随包 skills 目录。 */
  assets?: readonly Asset[];
  /** 外部技能已存在且摘要不同时是否允许覆盖；默认按冲突处理。 */
  updateExternal?: boolean;
}

export interface BundleLoadResult {
  assets: Asset[];
  workflowId: string;
  skills: string[];
  externalSkills: string[];
}

const DEFAULT_ASSETS: readonly Asset[] = [
  {
    source: ".",
    destination: path.join(".agents", "skills"),
    mode: "merge",
  },
];

/**
 * 安装器先完整预检，只有没有任何 conflict 时才写入。
 * `merge` 保留目标额外文件和目录；`replace-directory` 把整个目标技能目录替换为源目录。
 */
export async function installWorkflowAssets({
  sourceRoot,
  targetRoot,
  dryRun = false,
  assets = DEFAULT_ASSETS,
  updateExternal = false,
}: InstallOptions): Promise<InstallResult> {
  const source = path.resolve(sourceRoot);
  const target = path.resolve(targetRoot);
  const result: InstallResult = {
    sourceRoot: source,
    targetRoot: target,
    dryRun,
    createdDirectories: [],
    createdFiles: [],
    updatedFiles: [],
    replacedDirectories: [],
    reusedDirectories: [],
    conflicts: [],
  };
  const plan: PlanOperation[] = [];
  const plannedDirectories = new Set<string>();
  const planning = {
    sourceRoot: source,
    targetRoot: target,
    result,
    plan,
    plannedDirectories,
    updateExternal,
  };

  const targetStats = await lstatOrUndefined(target);
  if (targetStats && !targetStats.isDirectory()) {
    result.conflicts.push({ path: target, reason: "安装目标已存在且不是目录" });
    return result;
  }

  for (const asset of assets) {
    const assetSource = path.resolve(source, asset.source);
    const destination = path.resolve(target, asset.destination);
    assertInside(target, destination);

    const stats = await lstatOrUndefined(assetSource);
    if (!stats) throw new Error(`安装源不存在：${assetSource}`);

    const mode = asset.mode ?? "merge";
    if (mode === "replace-directory") {
      if (!stats.isDirectory()) {
        result.conflicts.push({ path: assetSource, reason: "替换源必须是目录" });
        continue;
      }
      await planReplaceDirectory(planning, assetSource, destination);
      continue;
    }
    if (mode === "install-external") {
      if (!stats.isDirectory()) {
        result.conflicts.push({ path: assetSource, reason: "外部技能源必须是目录" });
        continue;
      }
      await planExternalDirectory(planning, assetSource, destination);
      continue;
    }

    if (stats.isDirectory()) {
      await planMergeDirectory(planning, assetSource, destination);
    } else if (stats.isFile()) {
      await planMergeFile(planning, assetSource, destination);
    } else {
      result.conflicts.push({
        path: assetSource,
        reason: "安装源包含不支持的链接或特殊文件",
      });
    }
  }

  if (!dryRun && result.conflicts.length === 0) {
    await mkdir(target, { recursive: true });
    await executePlan(plan);
  }
  return result;
}

/**
 * 读取、校验并展开一个可分享 bundle。
 * workflow 校验一次执行 engine 的 bundleChecks：图与引用、命名约定、技能存在性
 * （bundle 或目标安装目录），以及 bundle 内技能的文档契约。本函数只补充 bundle 目录结构
 * 与安装目标相关的检查。
 */
export async function loadBundle(
  bundleRoot: string,
  targetRoot: string,
): Promise<BundleLoadResult> {
  const root = path.resolve(bundleRoot);
  const target = path.resolve(targetRoot);
  const rootStats = await lstatOrUndefined(root);
  if (!rootStats?.isDirectory()) throw new Error(`bundle 不存在：${root}`);

  const workflowPath = path.join(root, "workflow.yaml");
  const workflowStats = await lstatOrUndefined(workflowPath);
  if (!workflowStats?.isFile()) throw new Error(`workflow.yaml 缺失或不是文件：${workflowPath}`);
  const workflowText = await readFile(workflowPath, "utf8");

  const skillDirectories = await readBundleSkills(root);
  const externalSkillDirectories = await readBundleExternalSkills(root);
  const overlap = skillDirectories.filter((skill) => externalSkillDirectories.includes(skill));
  if (overlap.length > 0) {
    throw new Error(`external 中的技能不能与 skills 重名：${overlap.join("、")}`);
  }

  if (!existsSync(path.join(target, ".agents", "skills", "kora-wf", "SKILL.md"))) {
    throw new Error(`目标未安装 kora-wf，请先执行 kora-wf install：${target}`);
  }

  const bundledSkills = new Set(skillDirectories);
  const bundledExternal = new Set(externalSkillDirectories);
  const inspection = inspectWorkflowText(
    workflowText,
    bundleChecks({
      skillExists: (skill) =>
        bundledSkills.has(skill) ||
        (isPlainName(skill) && existsSync(path.join(target, ".agents", "skills", skill, "SKILL.md"))),
      resolveExternalSkill: (skill) =>
        bundledExternal.has(skill) ? path.join(root, "external", skill) : undefined,
      readSkill: (skill) =>
        bundledSkills.has(skill)
          ? readFileSync(path.join(root, "skills", skill, "SKILL.md"), "utf8")
          : undefined,
    }),
  );
  if (!inspection.success) throw bundleWorkflowError(workflowPath, inspection.diagnostics);
  const workflowId = inspection.workflow.id;

  const usedExternal = new Set(inspection.workflow.nodes.flatMap((node) => node.uses));
  const unusedExternal = externalSkillDirectories.filter((skill) => !usedExternal.has(skill));
  if (unusedExternal.length > 0) {
    throw new Error(`external 中的技能未被 workflow 使用：${unusedExternal.join("、")}`);
  }

  await verifyExternalLock(root, externalSkillDirectories);

  const assets: Asset[] = skillDirectories.map((skill) => ({
    source: path.join("skills", skill),
    destination: path.join(".agents", "skills", skill),
    mode: "replace-directory",
  }));
  for (const skill of externalSkillDirectories) {
    assets.push({
      source: path.join("external", skill),
      destination: path.join(".agents", "skills", skill),
      mode: "install-external",
    });
  }
  assets.push({
    source: "workflow.yaml",
    destination: path.join(".agents", "skills", "kora-wf", "workflows", `${workflowId}.yaml`),
    mode: "merge",
  });

  return {
    assets,
    workflowId,
    skills: skillDirectories,
    externalSkills: externalSkillDirectories,
  };
}

/** 校验 zip 中的 external.lock.json 与 external/ 快照一致；没有清单或没有外部技能时跳过。 */
async function verifyExternalLock(root: string, externalSkills: readonly string[]): Promise<void> {
  const lock = await readExternalLock(root);
  if (lock === undefined) return;
  const locked = Object.keys(lock.skills).sort();
  const actual = [...externalSkills].sort();
  if (locked.join("\n") !== actual.join("\n")) {
    throw new Error(
      `${EXTERNAL_LOCK_FILE} 的外部技能与 external/ 不一致：清单 [${locked.join(", ")}]，快照 [${actual.join(", ")}]`,
    );
  }
  for (const skill of externalSkills) {
    const digest = await digestSkillDirectory(path.join(root, "external", skill));
    if (digest !== lock.skills[skill]?.digest) {
      throw new Error(
        `${EXTERNAL_LOCK_FILE} 中技能 "${skill}" 的摘要与 external/ 快照不一致`,
      );
    }
  }
}

interface PlanningContext {
  sourceRoot: string;
  targetRoot: string;
  result: InstallResult;
  plan: PlanOperation[];
  plannedDirectories: Set<string>;
  updateExternal: boolean;
}

type PlanOperation =
  | { kind: "create-directory"; destination: string }
  | { kind: "merge-file"; source: string; destination: string }
  | { kind: "replace-directory"; source: string; destination: string };

async function planMergeDirectory(
  planning: PlanningContext,
  sourceDirectory: string,
  destinationDirectory: string,
): Promise<void> {
  if (!(await ensureDirectory(planning, destinationDirectory))) return;

  const entries = await readdir(sourceDirectory, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const sourcePath = path.join(sourceDirectory, entry.name);
    const destinationPath = path.join(destinationDirectory, entry.name);
    if (entry.isDirectory()) {
      await planMergeDirectory(planning, sourcePath, destinationPath);
    } else if (entry.isFile()) {
      await planMergeFile(planning, sourcePath, destinationPath);
    } else {
      planning.result.conflicts.push({
        path: sourcePath,
        reason: "安装源包含不支持的链接或特殊文件",
      });
    }
  }
}

async function planMergeFile(
  planning: PlanningContext,
  sourcePath: string,
  destinationPath: string,
): Promise<void> {
  if (!(await ensureDirectory(planning, path.dirname(destinationPath)))) return;
  const destinationStats = await lstatOrUndefined(destinationPath);
  if (destinationStats && !destinationStats.isFile()) {
    planning.result.conflicts.push({
      path: destinationPath,
      reason: "目标路径已存在且不是普通文件",
    });
    return;
  }

  const relative = relativePath(planning.targetRoot, destinationPath);
  if (destinationStats) planning.result.updatedFiles.push(relative);
  else planning.result.createdFiles.push(relative);
  planning.plan.push({ kind: "merge-file", source: sourcePath, destination: destinationPath });
}

async function planExternalDirectory(
  planning: PlanningContext,
  sourceDirectory: string,
  destinationDirectory: string,
): Promise<void> {
  if (!(await ensureDirectory(planning, path.dirname(destinationDirectory)))) return;

  const destinationStats = await lstatOrUndefined(destinationDirectory);
  if (destinationStats) {
    if (!destinationStats.isDirectory()) {
      planning.result.conflicts.push({
        path: destinationDirectory,
        reason: "外部技能目标已存在且不是目录",
      });
      return;
    }
    let same = false;
    try {
      const [sourceDigest, destinationDigest] = await Promise.all([
        digestSkillDirectory(sourceDirectory),
        digestSkillDirectory(destinationDirectory),
      ]);
      same = sourceDigest === destinationDigest;
    } catch (error) {
      planning.result.conflicts.push({
        path: destinationDirectory,
        reason: `无法比较外部技能摘要：${error instanceof Error ? error.message : String(error)}`,
      });
      return;
    }
    if (same) {
      planning.result.reusedDirectories.push(
        relativePath(planning.targetRoot, destinationDirectory),
      );
      return;
    }
    if (!planning.updateExternal) {
      planning.result.conflicts.push({
        path: destinationDirectory,
        reason: "外部技能已存在且内容不同；加 --update-external 覆盖",
      });
      return;
    }
  }
  await planReplaceDirectory(planning, sourceDirectory, destinationDirectory);
}

async function planReplaceDirectory(
  planning: PlanningContext,
  sourceDirectory: string,
  destinationDirectory: string,
): Promise<void> {
  if (!(await ensureDirectory(planning, path.dirname(destinationDirectory)))) return;
  const destinationStats = await lstatOrUndefined(destinationDirectory);
  if (destinationStats && !destinationStats.isDirectory()) {
    planning.result.conflicts.push({
      path: destinationDirectory,
      reason: "技能目标已存在且不是目录",
    });
    return;
  }
  if (destinationStats && !planning.plannedDirectories.has(destinationDirectory)) {
    planning.result.replacedDirectories.push(
      relativePath(planning.targetRoot, destinationDirectory),
    );
  } else {
    addCreatedDirectory(planning, destinationDirectory);
  }

  await collectReplacementFiles(
    planning,
    sourceDirectory,
    destinationDirectory,
    destinationStats !== undefined,
  );
  planning.plan.push({
    kind: "replace-directory",
    source: sourceDirectory,
    destination: destinationDirectory,
  });
}

async function collectReplacementFiles(
  planning: PlanningContext,
  sourceDirectory: string,
  destinationDirectory: string,
  replacedRootExists: boolean,
): Promise<void> {
  const entries = await readdir(sourceDirectory, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const sourcePath = path.join(sourceDirectory, entry.name);
    const destinationPath = path.join(destinationDirectory, entry.name);
    if (entry.isDirectory()) {
      await collectReplacementFiles(
        planning,
        sourcePath,
        destinationPath,
        replacedRootExists,
      );
    } else if (entry.isFile()) {
      const existingFile = replacedRootExists
        ? await lstatOrUndefined(destinationPath)
        : undefined;
      const relative = relativePath(planning.targetRoot, destinationPath);
      if (existingFile?.isFile()) planning.result.updatedFiles.push(relative);
      else planning.result.createdFiles.push(relative);
    } else {
      planning.result.conflicts.push({
        path: sourcePath,
        reason: "技能目录包含不支持的链接或特殊文件",
      });
    }
  }
}

async function ensureDirectory(
  planning: PlanningContext,
  destinationDirectory: string,
): Promise<boolean> {
  assertInside(planning.targetRoot, destinationDirectory);
  const chain: string[] = [];
  let current = destinationDirectory;
  while (current !== planning.targetRoot) {
    const stats = await lstatOrUndefined(current);
    if (stats) {
      if (!stats.isDirectory()) {
        planning.result.conflicts.push({
          path: current,
          reason: "目标路径已存在且不是目录",
        });
        return false;
      }
      break;
    }
    chain.push(current);
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }

  for (const directory of chain.reverse()) addCreatedDirectory(planning, directory);
  return true;
}

function addCreatedDirectory(planning: PlanningContext, directory: string): void {
  if (planning.plannedDirectories.has(directory)) return;
  planning.plannedDirectories.add(directory);
  planning.result.createdDirectories.push(relativePath(planning.targetRoot, directory));
  planning.plan.push({ kind: "create-directory", destination: directory });
}

async function executePlan(plan: readonly PlanOperation[]): Promise<void> {
  for (const operation of plan) {
    switch (operation.kind) {
      case "create-directory":
        await mkdir(operation.destination, { recursive: true });
        break;
      case "merge-file":
        await replaceFileAtomically(operation.source, operation.destination);
        break;
      case "replace-directory":
        await replaceDirectory(operation.source, operation.destination);
        break;
    }
  }
}

async function replaceDirectory(source: string, destination: string): Promise<void> {
  const parent = path.dirname(destination);
  const token = `${process.pid}-${randomUUID()}`;
  const temporary = path.join(parent, `.workflow-install-${token}`);
  const backup = path.join(parent, `.workflow-backup-${token}`);
  let backedUp = false;
  try {
    await cp(source, temporary, { recursive: true, errorOnExist: true, force: false });
    if (await lstatOrUndefined(destination)) {
      await rename(destination, backup);
      backedUp = true;
    }
    await rename(temporary, destination);
    if (backedUp) await rm(backup, { recursive: true, force: true });
  } catch (error) {
    if (backedUp && !(await lstatOrUndefined(destination)) && (await lstatOrUndefined(backup))) {
      await rename(backup, destination);
    }
    throw error;
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

async function replaceFileAtomically(
  sourcePath: string,
  destinationPath: string,
): Promise<void> {
  const temporaryPath = path.join(
    path.dirname(destinationPath),
    `.workflow-install-${process.pid}-${randomUUID()}`,
  );
  try {
    await copyFile(sourcePath, temporaryPath);
    await rename(temporaryPath, destinationPath);
  } finally {
    await unlink(temporaryPath).catch((error: unknown) => {
      if (!isNotFound(error)) throw error;
    });
  }
}

function assertInside(root: string, candidate: string): void {
  const relative = path.relative(root, candidate);
  if (relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== "..")) return;
  throw new Error(`安装目标越界：${candidate}`);
}

function relativePath(root: string, file: string): string {
  return path.relative(root, file);
}
