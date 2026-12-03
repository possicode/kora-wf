import type { ResCodeItem } from "@possicode/kora-wf-board-contract";

/**
 * 业务异常：携带响应码，transport 层原样写入响应体。
 * detail 是本次的具体原因（文件路径、校验错误等），追加在响应码的 msg 之后。
 */
export class BoardError extends Error {
  readonly code: number;

  constructor(item: ResCodeItem, detail?: string) {
    super(detail ? `${item.msg}: ${detail}` : item.msg);
    this.name = "BoardError";
    this.code = item.code;
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
