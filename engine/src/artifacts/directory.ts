import { lstat, readdir } from "node:fs/promises";
import path from "node:path";
import type { ArtifactKind } from "./kinds.js";

/** directory：必须是目录，且（递归）至少包含一个非空文件。 */
export const directoryKind: ArtifactKind = {
  async inspect(absolutePath, stats) {
    if (!stats.isDirectory()) return "must be a directory";
    const hasContent = await containsNonEmptyFile(absolutePath).catch(() => undefined);
    if (hasContent === undefined) return "cannot be read";
    if (!hasContent) return "must contain at least one non-empty file";
    return undefined;
  },
};

async function containsNonEmptyFile(directory: string): Promise<boolean> {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isFile() && (await lstat(entryPath)).size > 0) return true;
    if (entry.isDirectory() && (await containsNonEmptyFile(entryPath))) return true;
  }
  return false;
}
