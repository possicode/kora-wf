import type { ApiErrorCode } from "./types.js";

/** 可预期的读取错误，路由层按 code 映射为 HTTP 状态码。 */
export class BoardError extends Error {
  constructor(
    readonly code: ApiErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "BoardError";
  }
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
