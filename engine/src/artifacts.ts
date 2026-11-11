import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readdir } from "node:fs/promises";
import path from "node:path";
import type { ArtifactState, OutputSpec } from "./types.js";

const HASH_CONCURRENCY = 8;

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

      const details =
        spec.type === "file"
          ? { sha256: (await hashFile(absolutePath)).sha256, size: stats.size }
          : await hashDirectory(absolutePath);

      return [
        name,
        {
          path: path.relative(path.dirname(outputDir), absolutePath),
          type: spec.type,
          ...details,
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

async function hashFile(filePath: string): Promise<{ sha256: string; size: number }> {
  const hash = createHash("sha256");
  let size = 0;
  await new Promise<void>((resolve, reject) => {
    const stream = createReadStream(filePath);
    stream.on("data", (chunk: Buffer) => {
      size += chunk.length;
      hash.update(chunk);
    });
    stream.on("error", reject);
    stream.on("end", resolve);
  });
  return { sha256: hash.digest("hex"), size };
}

async function hashDirectory(
  directory: string,
): Promise<{ sha256: string; size: number }> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: Array<{ relativePath: string; absolutePath: string }> = [];

  for (const entry of entries) {
    const absolutePath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      const nested = await listFilePaths(absolutePath);
      files.push(...nested);
    } else if (entry.isFile()) {
      files.push({ relativePath: entry.name, absolutePath });
    }
  }

  files.sort((a, b) =>
    a.relativePath < b.relativePath ? -1 : a.relativePath > b.relativePath ? 1 : 0,
  );

  const hashed = await mapLimit(files, HASH_CONCURRENCY, async (file) => ({
    relativePath: file.relativePath,
    ...(await hashFile(file.absolutePath)),
  }));

  const hash = createHash("sha256");
  let size = 0;

  for (const file of hashed) {
    size += file.size;
    hash.update(`${file.relativePath}\0${file.sha256}\n`);
  }

  return { sha256: hash.digest("hex"), size };
}

async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;

  const run = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++;
      results[index] = await worker(items[index] as T);
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, run),
  );
  return results;
}

async function listFilePaths(directory: string): Promise<
  Array<{ relativePath: string; absolutePath: string }>
> {
  const result: Array<{ relativePath: string; absolutePath: string }> = [];
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const absolutePath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      const nested = await listFilePaths(absolutePath);
      result.push(
        ...nested.map((item) => ({
          relativePath: path.join(entry.name, item.relativePath),
          absolutePath: item.absolutePath,
        })),
      );
    } else if (entry.isFile()) {
      result.push({ relativePath: entry.name, absolutePath });
    }
  }
  return result;
}
