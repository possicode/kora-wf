import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import {
  copyFile,
  cp,
  lstat,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  unlink,
} from "node:fs/promises";
import path from "node:path";
import {
  type Diagnostic,
  formatDiagnostic,
  inspectWorkflowText,
} from "@possicode/kora-wf-engine";

export type AssetMode = "merge" | "replace-directory";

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
  conflicts: InstallConflict[];
}

export interface InstallOptions {
  sourceRoot: string;
  targetRoot: string;
  dryRun?: boolean;
  /** 省略时安装随包 skills 目录。 */
  assets?: readonly Asset[];
}

export interface BundleLoadResult {
  assets: Asset[];
  workflowId: string;
  skills: string[];
}

const DEFAULT_ASSETS: readonly Asset[] = [
  {
    source: ".",
    destination: path.join(".agents", "skills"),
    mode: "merge",
  },
];

const WORKFLOW_NAME = /^[a-z][a-z0-9-]*$/;
const SKILL_NAME = /^kw-[a-z][a-z0-9-]*$/;
const RESERVED_WORKFLOW_IDS = new Set(["create-workflow"]);
const RESERVED_SKILL_NAMES = new Set([
  "kora-wf",
  "kw-create-intake",
  "kw-create-design",
  "kw-create-generate",
  "kw-create-validate",
  "kw-create-publish",
  "kw-node-skill",
]);

/**
 * 安装器先完整预检，只有没有任何 conflict 时才写入。
 * `merge` 保留目标额外文件和目录；`replace-directory` 把整个目标技能目录替换为源目录。
 */
export async function installWorkflowAssets({
  sourceRoot,
  targetRoot,
  dryRun = false,
  assets = DEFAULT_ASSETS,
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
    conflicts: [],
  };
  const plan: PlanOperation[] = [];
  const plannedDirectories = new Set<string>();
  const planning = { sourceRoot: source, targetRoot: target, result, plan, plannedDirectories };

  const targetStats = await statOrUndefined(target);
  if (targetStats && !targetStats.isDirectory()) {
    result.conflicts.push({ path: target, reason: "安装目标已存在且不是目录" });
    return result;
  }

  for (const asset of assets) {
    const assetSource = path.resolve(source, asset.source);
    const destination = path.resolve(target, asset.destination);
    assertInside(target, destination);

    const stats = await statOrUndefined(assetSource);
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
 * workflow 校验复用 engine；技能存在性同时检查 bundle 和目标安装目录。
 */
export async function loadBundle(
  bundleRoot: string,
  targetRoot: string,
): Promise<BundleLoadResult> {
  const root = path.resolve(bundleRoot);
  const target = path.resolve(targetRoot);
  const rootStats = await statOrUndefined(root);
  if (!rootStats?.isDirectory()) throw new Error(`bundle 不存在：${root}`);

  const workflowPath = path.join(root, "workflow.yaml");
  const workflowStats = await statOrUndefined(workflowPath);
  if (!workflowStats?.isFile()) throw new Error(`workflow.yaml 缺失或不是文件：${workflowPath}`);
  const workflowText = await readFile(workflowPath, "utf8");

  const skillDirectories = await readBundleSkillDirectories(root);
  const initial = inspectWorkflowText(workflowText, { skillExists: () => true });
  if (!initial.success) throw bundleWorkflowError(workflowPath, initial.diagnostics);

  const workflowId = initial.workflow.id;
  if (RESERVED_WORKFLOW_IDS.has(workflowId)) {
    throw new Error(`workflow id 为保留名称：${workflowId}`);
  }
  if (!WORKFLOW_NAME.test(workflowId)) {
    throw new Error(`workflow id 不合法：${workflowId}`);
  }

  for (const node of initial.workflow.nodes) {
    assertSafeSkillName(node.skill, "workflow");
  }
  for (const skill of skillDirectories) {
    assertSafeSkillName(skill, "bundle");
  }

  if (!existsSync(path.join(target, ".agents", "skills", "kora-wf", "SKILL.md"))) {
    throw new Error(`目标未安装 kora-wf，请先执行 kora-wf install：${target}`);
  }

  const bundledSkills = new Set(skillDirectories);
  const missingSkills = [
    ...new Set(
      initial.workflow.nodes
        .map((node) => node.skill)
        .filter(
          (skill) =>
            !bundledSkills.has(skill) &&
            !existsSync(path.join(target, ".agents", "skills", skill, "SKILL.md")),
        ),
    ),
  ];
  if (missingSkills.length > 0) {
    throw new Error(`技能不存在：${missingSkills.join("、")}`);
  }

  const finalInspection = inspectWorkflowText(workflowText, {
    skillExists: (skill) =>
      bundledSkills.has(skill) ||
      existsSync(path.join(target, ".agents", "skills", skill, "SKILL.md")),
  });
  if (!finalInspection.success) {
    throw bundleWorkflowError(workflowPath, finalInspection.diagnostics);
  }

  const assets: Asset[] = skillDirectories.map((skill) => ({
    source: path.join("skills", skill),
    destination: path.join(".agents", "skills", skill),
    mode: "replace-directory",
  }));
  assets.push({
    source: "workflow.yaml",
    destination: path.join(".agents", "skills", "kora-wf", "workflows", `${workflowId}.yaml`),
    mode: "merge",
  });

  return { assets, workflowId, skills: skillDirectories };
}

interface PlanningContext {
  sourceRoot: string;
  targetRoot: string;
  result: InstallResult;
  plan: PlanOperation[];
  plannedDirectories: Set<string>;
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
  const destinationStats = await statOrUndefined(destinationPath);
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

async function planReplaceDirectory(
  planning: PlanningContext,
  sourceDirectory: string,
  destinationDirectory: string,
): Promise<void> {
  if (!(await ensureDirectory(planning, path.dirname(destinationDirectory)))) return;
  const destinationStats = await statOrUndefined(destinationDirectory);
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
        ? await statOrUndefined(destinationPath)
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
    const stats = await statOrUndefined(current);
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
    if (await statOrUndefined(destination)) {
      await rename(destination, backup);
      backedUp = true;
    }
    await rename(temporary, destination);
    if (backedUp) await rm(backup, { recursive: true, force: true });
  } catch (error) {
    if (backedUp && !(await statOrUndefined(destination)) && (await statOrUndefined(backup))) {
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

async function readBundleSkillDirectories(bundleRoot: string): Promise<string[]> {
  const skillsRoot = path.join(bundleRoot, "skills");
  const stats = await statOrUndefined(skillsRoot);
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
      files.add(relativePath(root, entryPath));
    } else {
      throw new Error(`技能目录包含不支持的链接或特殊文件：${entryPath}`);
    }
  }
}

function assertSafeSkillName(skill: string, source: "workflow" | "bundle"): void {
  const where = source === "workflow" ? "定义中" : "bundle 中";
  if (RESERVED_SKILL_NAMES.has(skill)) {
    throw new Error(`${where}技能名为内置保留名称：${skill}`);
  }
  if (!SKILL_NAME.test(skill)) {
    throw new Error(`${where}技能名必须匹配 ^kw-[a-z][a-z0-9-]*$：${skill}`);
  }
}

function bundleWorkflowError(origin: string, diagnostics: readonly Diagnostic[]): Error {
  const errors = diagnostics.filter((diagnostic) => diagnostic.severity === "error");
  const messages = errors.map((diagnostic) => formatDiagnostic(diagnostic));
  return new Error(`workflow.yaml 无效：${origin}\n${messages.map((line) => `- ${line}`).join("\n")}`);
}

function assertInside(root: string, candidate: string): void {
  const relative = path.relative(root, candidate);
  if (relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== "..")) return;
  throw new Error(`安装目标越界：${candidate}`);
}

function relativePath(root: string, file: string): string {
  return path.relative(root, file);
}

async function statOrUndefined(filePath: string) {
  try {
    return await lstat(filePath);
  } catch (error) {
    if (isNotFound(error)) return undefined;
    throw error;
  }
}

function isNotFound(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    (error as NodeJS.ErrnoException).code === "ENOENT"
  );
}
