import type { Context } from "hono";
import type { ApiResponse } from "@possicode/kora-wf-board-contract";
import { GENERAL_RES_CODE } from "@possicode/kora-wf-board-contract";
import { BoardError, errorMessage } from "../errors.ts";

/**
 * 响应边界：统一响应包装。路由返回 ApiResult.success，异常由 app.onError(ApiResult.failure) 处理。
 * 对应 task-flow-server 的 ResponseInterceptor 与 HttpExceptionFilter；HTTP 状态恒为 200，结果只看 code。
 */
export class ApiResult {
  /** 成功：`{ code: 0, msg: "success", data }`。 */
  static success<T>(context: Context, data: T): Response {
    const { code, msg } = GENERAL_RES_CODE.SUCCESS;
    return context.json<ApiResponse<T>>({ code, msg, data });
  }

  /** 失败：BoardError 原样输出响应码，其余异常一律 SERVER_ERROR。 */
  static failure(error: unknown, context: Context): Response {
    if (error instanceof BoardError) {
      return context.json<ApiResponse<null>>({ code: error.code, msg: error.message, data: null });
    }
    const { code, msg } = GENERAL_RES_CODE.SERVER_ERROR;
    return context.json<ApiResponse<null>>({ code, msg: `${msg}: ${errorMessage(error)}`, data: null });
  }
}
