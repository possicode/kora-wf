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
  bundleWorkflowError,
  readBundleSkills,
} from "../bundle/read.ts";
import { isNotFound, lstatOrUndefined } from "../shared/fs.ts";
import { isPlainName } from "../shared/skill-name.ts";

export type AssetMode = "merge" | "replace-directory";

export interface Asset {
  source: string;
  destination: string;
  mode?: AssetMode;
  /**
   * `replace-directory` 时从目标保留的相对子路径，用于技能目录内被多方共写的目录
   * （如驱动技能的 `assets/workflows`）：目标独有的文件保留，与源同名的仍以源为准。
   */
  preserve?: readonly string[];
}

interface InstallConflict {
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
}

export interface InstallOptions {
  sourceRoot: string;
  targetRoot: string;
  dryRun?: boolean;
  /** 省略时把 `sourceRoot` 下每个技能目录整体替换到 `.agents/skills/<skill>`。 */
  assets?: readonly Asset[];
}

export interface BundleLoadResult {
  assets: Asset[];
  workflowId: string;
  skills: string[];
}

/**
 * 安装器先完整预检，预检不通过直接抛错且零写入。
 * `.agents/skills` 这一层按 merge 处理，只补目录；`replace-directory` 把整个目标技能目录
 * 替换为源目录，用于我们提供的技能，旧版本残留文件随之删除。
 */
export async function installWorkflowAssets({
  sourceRoot,
  targetRoot,
  dryRun = false,
  assets,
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
  };
  const plan: PlanOperation[] = [];
  const plannedDirectories = new Set<string>();
  const conflicts: InstallConflict[] = [];
  const planning = {
    sourceRoot: source,
    targetRoot: target,
    result,
    plan,
    plannedDirectories,
    conflicts,
  };

  const targetStats = await lstatOrUndefined(target);
  if (targetStats && !targetStats.isDirectory()) {
    throw conflictError([{ path: target, reason: "安装目标已存在且不是目录" }]);
  }

  const resolvedAssets = assets ?? (await defaultAssets(source));

  for (const asset of resolvedAssets) {
    const assetSource = path.resolve(source, asset.source);
    const destination = path.resolve(target, asset.destination);
    assertInside(target, destination);

    const stats = await lstatOrUndefined(assetSource);
    if (!stats) throw new Error(`安装源不存在：${assetSource}`);

    const mode = asset.mode ?? "merge";
    if (mode === "replace-directory") {
      if (!stats.isDirectory()) {
        conflicts.push({ path: assetSource, reason: "替换源必须是目录" });
        continue;
      }
      await planReplaceDirectory(planning, assetSource, destination, asset.preserve ?? []);
      continue;
    }

    if (stats.isDirectory()) {
      await planMergeDirectory(planning, assetSource, destination);
    } else if (stats.isFile()) {
      await planMergeFile(planning, assetSource, destination);
    } else {
      conflicts.push({
        path: assetSource,
        reason: "安装源包含不支持的链接或特殊文件",
      });
    }
  }

  if (conflicts.length > 0) throw conflictError(conflicts);
  if (!dryRun) {
    await mkdir(target, { recursive: true });
    await executePlan(plan);
  }
  return result;
}

function conflictError(conflicts: readonly InstallConflict[]): Error {
  const lines = conflicts.map((conflict) => `- ${conflict.path}：${conflict.reason}`);
  return new Error(`安装目标存在冲突，未写入任何文件\n${lines.join("\n")}`);
}

/**
 * 随包安装的默认资产：`skills/` 目录只作为容器合并，其中每个技能目录整体替换；
 * 驱动技能内的 `assets/workflows` 由 bundle 与本包共写，替换时保留目标独有文件。
 */
async function defaultAssets(sourceRoot: string): Promise<Asset[]> {
  const stats = await lstatOrUndefined(sourceRoot);
  if (!stats?.isDirectory()) throw new Error(`安装源不存在：${sourceRoot}`);

  const entries = await readdir(sourceRoot, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  return entries.map((entry) => {
    if (!entry.isDirectory()) {
      throw new Error(`安装源只能包含技能目录：${path.join(sourceRoot, entry.name)}`);
    }
    return {
      source: entry.name,
      destination: path.join(".agents", "skills", entry.name),
      mode: "replace-directory" as const,
      ...(entry.name === "kora-wf"
        ? { preserve: [path.join("assets", "workflows")] }
        : {}),
    };
  });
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

  if (!existsSync(path.join(target, ".agents", "skills", "kora-wf", "SKILL.md"))) {
    throw new Error(`目标未安装 kora-wf，请先执行 kora-wf install：${target}`);
  }

  const bundledSkills = new Set(skillDirectories);
  const inspection = inspectWorkflowText(
    workflowText,
    bundleChecks({
      skillExists: (skill) =>
        bundledSkills.has(skill) ||
        (isPlainName(skill) && existsSync(path.join(target, ".agents", "skills", skill, "SKILL.md"))),
      readSkill: (skill) =>
        bundledSkills.has(skill)
          ? readFileSync(path.join(root, "skills", skill, "SKILL.md"), "utf8")
          : undefined,
    }),
  );
  if (!inspection.success) throw bundleWorkflowError(workflowPath, inspection.diagnostics);
  const workflowId = inspection.workflow.id;

  const assets: Asset[] = skillDirectories.map((skill) => ({
    source: path.join("skills", skill),
    destination: path.join(".agents", "skills", skill),
    mode: "replace-directory",
  }));
  assets.push({
    source: "workflow.yaml",
    destination: path.join(".agents", "skills", "kora-wf", "assets", "workflows", `${workflowId}.yaml`),
    mode: "merge",
  });

  return {
    assets,
    workflowId,
    skills: skillDirectories,
  };
}

interface PlanningContext {
  sourceRoot: string;
  targetRoot: string;
  result: InstallResult;
  plan: PlanOperation[];
  plannedDirectories: Set<string>;
  conflicts: InstallConflict[];
}

type PlanOperation =
  | { kind: "create-directory"; destination: string }
  | { kind: "merge-file"; source: string; destination: string }
  | {
      kind: "replace-directory";
      source: string;
      destination: string;
      preserve: readonly string[];
    };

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
      planning.conflicts.push({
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
    planning.conflicts.push({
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

async function planReplaceDirectory(
  planning: PlanningContext,
  sourceDirectory: string,
  destinationDirectory: string,
  preserve: readonly string[],
): Promise<void> {
  if (!(await ensureDirectory(planning, path.dirname(destinationDirectory)))) return;
  const destinationStats = await lstatOrUndefined(destinationDirectory);
  if (destinationStats && !destinationStats.isDirectory()) {
    planning.conflicts.push({
      path: destinationDirectory,
      reason: "技能目标已存在且不是目录",
    });
    return;
  }
  const destinationExists =
    destinationStats !== undefined && !(await isEmptyDirectory(destinationDirectory));
  if (destinationExists && !planning.plannedDirectories.has(destinationDirectory)) {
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
    destinationExists,
  );
  planning.plan.push({
    kind: "replace-directory",
    source: sourceDirectory,
    destination: destinationDirectory,
    preserve,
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
      planning.conflicts.push({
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
        planning.conflicts.push({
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

async function isEmptyDirectory(directory: string): Promise<boolean> {
  return (await readdir(directory)).length === 0;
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
        await replaceDirectory(operation.source, operation.destination, operation.preserve);
        break;
    }
  }
}

async function replaceDirectory(
  source: string,
  destination: string,
  preserve: readonly string[],
): Promise<void> {
  const parent = path.dirname(destination);
  const token = `${process.pid}-${randomUUID()}`;
  const temporary = path.join(parent, `.workflow-install-${token}`);
  const backup = path.join(parent, `.workflow-backup-${token}`);
  let backedUp = false;
  try {
    await cp(source, temporary, { recursive: true, errorOnExist: true, force: false });
    for (const relative of preserve) {
      await keepMissing(
        path.join(destination, relative),
        path.join(temporary, relative),
      );
    }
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

/** 把 `source` 中目标侧缺失的文件补进 `destination`，同名文件以 `destination`（新安装内容）为准。 */
async function keepMissing(source: string, destination: string): Promise<void> {
  const stats = await lstatOrUndefined(source);
  if (!stats) return;
  if (stats.isDirectory()) {
    await mkdir(destination, { recursive: true });
    for (const entry of await readdir(source)) {
      await keepMissing(path.join(source, entry), path.join(destination, entry));
    }
  } else if (stats.isFile() && !(await lstatOrUndefined(destination))) {
    await copyFile(source, destination);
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
