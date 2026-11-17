import { lstat } from "node:fs/promises";
import path from "node:path";
import type { ArtifactState, OutputSpec } from "./types.js";

export async function collectArtifacts(
  outputDir: string,
  specs: Record<string, OutputSpec>,
  options: { allowMissing?: boolean } = {},
): Promise<Record<string, ArtifactState>> {
  const entries = await Promise.all(
    Object.entries(specs).map(async ([name, spec]) => {
      const absolutePath = safeJoin(outputDir, spec.path);
      if (!(await exists(absolutePath))) {
        if (spec.required && !options.allowMissing) {
          throw new Error(`Node is missing required output "${name}" at ${spec.path}`);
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

      return [
        name,
        {
          path: path.relative(path.dirname(outputDir), absolutePath),
          type: spec.type,
        },
      ] as const;
    }),
  );

  return Object.fromEntries(
    entries.filter((entry): entry is readonly [string, ArtifactState] => entry !== undefined),
  );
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
