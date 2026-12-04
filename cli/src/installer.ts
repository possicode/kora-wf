import {
  copyFile,
  lstat,
  mkdir,
  readdir,
  rename,
  unlink,
} from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";

export interface AssetDirectory {
  source: string;
  destination: string;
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
  conflicts: InstallConflict[];
}

export interface InstallOptions {
  sourceRoot: string;
  targetRoot: string;
  dryRun?: boolean;
}

const ASSET_DIRECTORIES: AssetDirectory[] = [
  {
    source: ".",
    destination: path.join(".agents", "skills"),
  },
];

export async function installWorkflowAssets({
  sourceRoot,
  targetRoot,
  dryRun = false,
}: InstallOptions): Promise<InstallResult> {
  const source = path.resolve(sourceRoot);
  const target = path.resolve(targetRoot);
  await validateSource(source);

  const result: InstallResult = {
    sourceRoot: source,
    targetRoot: target,
    dryRun,
    createdDirectories: [],
    createdFiles: [],
    updatedFiles: [],
    conflicts: [],
  };

  if (!dryRun) await mkdir(target, { recursive: true });

  for (const asset of ASSET_DIRECTORIES) {
    await mergeDirectory({
      sourceDirectory: path.join(source, asset.source),
      destinationDirectory: path.join(target, asset.destination),
      relativeBase: asset.destination,
      dryRun,
      result,
    });
  }

  return result;
}

async function validateSource(sourceRoot: string): Promise<void> {
  for (const asset of ASSET_DIRECTORIES) {
    const sourcePath = path.join(sourceRoot, asset.source);
    const stats = await statOrUndefined(sourcePath);
    if (!stats?.isDirectory()) {
      throw new Error(`安装源目录不存在：${sourcePath}`);
    }
  }
}

interface MergeDirectoryOptions {
  sourceDirectory: string;
  destinationDirectory: string;
  relativeBase: string;
  dryRun: boolean;
  result: InstallResult;
}

async function mergeDirectory({
  sourceDirectory,
  destinationDirectory,
  relativeBase,
  dryRun,
  result,
}: MergeDirectoryOptions): Promise<void> {
  const destinationStats = await statOrUndefined(destinationDirectory);
  if (destinationStats && !destinationStats.isDirectory()) {
    result.conflicts.push({
      path: destinationDirectory,
      reason: "目标路径已存在且不是目录",
    });
    return;
  }

  if (!destinationStats) {
    result.createdDirectories.push(destinationDirectory);
    if (!dryRun) await mkdir(destinationDirectory, { recursive: true });
  }

  const entries = await readdir(sourceDirectory, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    const relativePath = path.join(relativeBase, entry.name);
    const sourcePath = path.join(sourceDirectory, entry.name);
    const destinationPath = path.join(destinationDirectory, entry.name);

    if (entry.isDirectory()) {
      await mergeDirectory({
        sourceDirectory: sourcePath,
        destinationDirectory: destinationPath,
        relativeBase: relativePath,
        dryRun,
        result,
      });
      continue;
    }

    if (!entry.isFile()) {
      result.conflicts.push({
        path: sourcePath,
        reason: "安装源包含不支持的链接或特殊文件",
      });
      continue;
    }

    const existing = await statOrUndefined(destinationPath);
    if (existing?.isDirectory()) {
      result.conflicts.push({
        path: destinationPath,
        reason: "目标中已有同名目录，无法写入文件",
      });
      continue;
    }

    if (existing) {
      result.updatedFiles.push(relativePath);
      if (!dryRun) await replaceFileAtomically(sourcePath, destinationPath);
    } else {
      result.createdFiles.push(relativePath);
      if (!dryRun) await replaceFileAtomically(sourcePath, destinationPath);
    }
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
