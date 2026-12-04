import type { ArtifactKind } from "./kinds.ts";

/** file：必须是普通文件且非空。 */
export const fileKind: ArtifactKind = {
  async inspect(_absolutePath, stats) {
    if (!stats.isFile()) return "must be a file";
    if (stats.size === 0) return "must be a non-empty file";
    return undefined;
  },
};
