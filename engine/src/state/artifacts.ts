import { lstat, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { ArtifactType } from "../domain.js";
import type { ArtifactOutputs, ArtifactState, RunState } from "./schema.js";

/**
 * 扫描产物只需要的声明字段子集；结构上兼容 workflow 的产物声明，
 * 这样 state/ 不必反向依赖 workflow/。
 */
interface DeclaredOutput {
  path: string;
  type: ArtifactType;
}
type DeclaredOutputs = Record<string, DeclaredOutput>;

/**
 * 一次底层产物扫描的结果。
 * waiting / failed 场景会同时使用已有的合格产物和问题清单，因此二者不是互斥结果。
 */
export interface OutputsScan {
  /** 当前存在、类型正确且非空的产物。 */
  outputs: ArtifactOutputs;
  /** 面向 agent 的问题描述；为空表示所有声明的产物都合格。 */
  issues: string[];
}

/**
 * 扫描节点产物：返回合格产物和全部问题，不抛异常。
 *
 * 缺失、类型不符、空文件、空目录、路径越界都只作为 issue 返回，
 * 严格与否交给调用方：completed 时按 issues 判失败，waiting / failed 时只取 outputs 保留半成品。
 */
export async function scanOutputs(
  outputDir: string,
  specs: DeclaredOutputs,
): Promise<OutputsScan> {
  const scans = await Promise.all(
    Object.entries(specs).map(([name, spec]) => inspectOutput(outputDir, name, spec)),
  );

  const outputs: ArtifactOutputs = {};
  const issues: string[] = [];
  for (const scan of scans) {
    if (scan.artifact) outputs[scan.name] = scan.artifact;
    if (scan.issue) issues.push(scan.issue);
  }
  return { outputs, issues };
}

/**
 * 核对 run.json 中记录的所有产物是否仍然存在且类型未变。
 * 产物目录被手工删除或替换时直接报错，避免把失效路径继续交给 agent。
 */
export async function assertRecordedArtifacts(
  state: RunState,
  excludedNodeIds: ReadonlySet<string> = new Set(),
): Promise<void> {
  for (const [nodeId, node] of Object.entries(state.nodes)) {
    if (excludedNodeIds.has(nodeId)) continue;
    for (const [name, artifact] of Object.entries(node.outputs)) {
      const stats = await stat(artifact.path).catch(() => undefined);
      if (!stats) {
        throw new Error(
          `Recorded output "${nodeId}.${name}" is missing at ${artifact.path}; the run directory has been modified, start a new run`,
        );
      }
      switch (artifact.type) {
        case ArtifactType.FILE:
          if (!stats.isFile()) {
            throw new Error(
              `Recorded output "${nodeId}.${name}" is no longer a file: ${artifact.path}`,
            );
          }
          break;
        case ArtifactType.DIRECTORY:
          if (!stats.isDirectory()) {
            throw new Error(
              `Recorded output "${nodeId}.${name}" is no longer a directory: ${artifact.path}`,
            );
          }
          break;
      }
    }
  }
}

interface OutputScan {
  name: string;
  artifact?: ArtifactState;
  issue?: string;
}

async function inspectOutput(
  outputDir: string,
  name: string,
  spec: DeclaredOutput,
): Promise<OutputScan> {
  const absolutePath = path.resolve(outputDir, spec.path);
  if (!isInside(outputDir, absolutePath)) {
    return {
      name,
      issue: `Output path escapes the node output directory: ${spec.path}`,
    };
  }

  const stats = await lstat(absolutePath).catch(() => undefined);
  if (!stats) {
    return { name, issue: `Node is missing output "${name}" at ${spec.path}` };
  }

  switch (spec.type) {
    case ArtifactType.FILE:
      if (!stats.isFile()) {
        return { name, issue: `Output "${name}" must be a file: ${spec.path}` };
      }
      if (stats.size === 0) {
        return { name, issue: `Output "${name}" must be a non-empty file: ${spec.path}` };
      }
      break;

    case ArtifactType.DIRECTORY: {
      if (!stats.isDirectory()) {
        return { name, issue: `Output "${name}" must be a directory: ${spec.path}` };
      }
      const hasContent = await directoryHasNonEmptyFile(absolutePath).catch(
        () => undefined,
      );
      if (hasContent === undefined) {
        return { name, issue: `Output "${name}" cannot be read: ${spec.path}` };
      }
      if (!hasContent) {
        return {
          name,
          issue: `Output "${name}" must contain at least one non-empty file: ${spec.path}`,
        };
      }
      break;
    }
  }

  return { name, artifact: { path: absolutePath, type: spec.type } };
}

async function directoryHasNonEmptyFile(directory: string): Promise<boolean> {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isFile()) {
      if ((await lstat(entryPath)).size > 0) return true;
      continue;
    }
    if (entry.isDirectory() && (await directoryHasNonEmptyFile(entryPath))) {
      return true;
    }
  }
  return false;
}

function isInside(root: string, target: string): boolean {
  const resolvedRoot = path.resolve(root);
  return target === resolvedRoot || target.startsWith(`${resolvedRoot}${path.sep}`);
}
