import { lstat, readdir, stat } from "node:fs/promises";
import path from "node:path";
import type { OutputSpec } from "../workflow/schema.js";
import type { ArtifactState, RunState } from "./schema.js";

type Outputs = Record<string, ArtifactState>;

/**
 * 严格收集节点产物：每个声明的产物都必须存在、类型正确且非空。
 * 节点上报 completed 时使用，任一不满足即抛错（调用方据此把节点判为 failed）。
 */
export function collectOutputs(
  outputDir: string,
  specs: Record<string, OutputSpec>,
): Promise<Outputs> {
  return collect(outputDir, specs, { strict: true });
}

/**
 * 宽松收集节点产物：只记录已经存在且类型正确的部分。
 * 节点 waiting / failed 时使用，保留半成品供续跑或排查。
 */
export function collectPartialOutputs(
  outputDir: string,
  specs: Record<string, OutputSpec>,
): Promise<Outputs> {
  return collect(outputDir, specs, { strict: false });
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
      if (artifact.type === "file" && !stats.isFile()) {
        throw new Error(
          `Recorded output "${nodeId}.${name}" is no longer a file: ${artifact.path}`,
        );
      }
      if (artifact.type === "directory" && !stats.isDirectory()) {
        throw new Error(
          `Recorded output "${nodeId}.${name}" is no longer a directory: ${artifact.path}`,
        );
      }
    }
  }
}

async function collect(
  outputDir: string,
  specs: Record<string, OutputSpec>,
  { strict }: { strict: boolean },
): Promise<Outputs> {
  const entries = await Promise.all(
    Object.entries(specs).map(async ([name, spec]) => {
      const absolutePath = safeJoin(outputDir, spec.path);
      if (!(await exists(absolutePath))) {
        if (strict) {
          throw new Error(`Node is missing output "${name}" at ${spec.path}`);
        }
        return undefined;
      }

      const stats = await lstat(absolutePath);
      if (spec.type === "file" && !stats.isFile()) {
        throw new Error(`Output "${name}" must be a file: ${spec.path}`);
      }
      if (spec.type === "directory" && !stats.isDirectory()) {
        throw new Error(`Output "${name}" must be a directory: ${spec.path}`);
      }
      if (strict) {
        if (spec.type === "file" && stats.size === 0) {
          throw new Error(`Output "${name}" must be a non-empty file: ${spec.path}`);
        }
        if (
          spec.type === "directory" &&
          !(await directoryHasNonEmptyFile(absolutePath))
        ) {
          throw new Error(
            `Output "${name}" must contain at least one non-empty file: ${spec.path}`,
          );
        }
      }

      const artifact: ArtifactState = { path: absolutePath, type: spec.type };
      return [name, artifact] as const;
    }),
  );

  return Object.fromEntries(
    entries.filter((entry): entry is readonly [string, ArtifactState] => entry !== undefined),
  );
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

function safeJoin(root: string, relativePath: string): string {
  const resolved = path.resolve(root, relativePath);
  const prefix = `${path.resolve(root)}${path.sep}`;
  if (resolved !== path.resolve(root) && !resolved.startsWith(prefix)) {
    throw new Error(`Output path escapes the node output directory: ${relativePath}`);
  }
  return resolved;
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await lstat(filePath);
    return true;
  } catch {
    return false;
  }
}
