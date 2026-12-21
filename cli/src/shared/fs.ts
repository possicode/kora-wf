import { lstat } from "node:fs/promises";

/** 读取路径自身信息，不跟随符号链接；不存在时返回 undefined，其他错误照常抛出。 */
export async function lstatOrUndefined(filePath: string) {
  try {
    return await lstat(filePath);
  } catch (error) {
    if (isNotFound(error)) return undefined;
    throw error;
  }
}

export function isNotFound(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    (error as NodeJS.ErrnoException).code === "ENOENT"
  );
}
