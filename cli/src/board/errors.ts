import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ApiErrorCode } from "./contract.js";

/** 可预期的读取错误，边界层按 code 映射为 HTTP 状态码。 */
export class BoardError extends Error {
  constructor(
    readonly code: ApiErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "BoardError";
  }
}

export const HTTP_STATUS: Record<ApiErrorCode, ContentfulStatusCode> = {
  not_found: 404,
  invalid_input: 400,
  workflow_invalid: 422,
  run_unsupported: 422,
  run_invalid: 422,
};

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
