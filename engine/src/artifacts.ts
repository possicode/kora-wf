import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readdir } from "node:fs/promises";
import path from "node:path";
import type { ArtifactState, OutputSpec } from "./types.js";

export async function collectArtifacts(
  outputDir: string,
  specs: Record<string, OutputSpec>,
  options: { allowMissing?: boolean } = {},
): Promise<Record<string, ArtifactState>> {
  const artifacts: Record<string, ArtifactState> = {};

  for (const [name, spec] of Object.entries(specs)) {
    const absolutePath = safeJoin(outputDir, spec.path);
    if (!(await exists(absolutePath))) {
      if (spec.required && !options.allowMissing) {
        throw new Error(`Node is missing required output "${name}" at ${spec.path}`);
      }
      continue;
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
        ? { sha256: await hashFile(absolutePath), size: stats.size }
        : await hashDirectory(absolutePath);

    artifacts[name] = {
      path: path.relative(path.dirname(outputDir), absolutePath),
      type: spec.type,
      ...details,
    };
  }

  return artifacts;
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

async function hashFile(filePath: string): Promise<string> {
  const hash = createHash("sha256");
  await new Promise<void>((resolve, reject) => {
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", resolve);
  });
  return hash.digest("hex");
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

  files.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  const hash = createHash("sha256");
  let size = 0;

  for (const file of files) {
    const stats = await lstat(file.absolutePath);
    const fileHash = await hashFile(file.absolutePath);
    size += stats.size;
    hash.update(`${file.relativePath}\0${fileHash}\n`);
  }

  return { sha256: hash.digest("hex"), size };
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
