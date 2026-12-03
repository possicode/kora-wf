import type { Context } from "hono";
import { z } from "zod";
import type { ApiResponse } from "@possicode/kora-wf-board-contract";
import { BoardError, errorMessage } from "../errors.ts";
import { GENERAL_RES_CODE } from "@possicode/kora-wf-board-contract";

/**
 * HTTP 边界：请求体校验与统一响应包装。路由只调用这里，不直接拼响应体。
 * HTTP 状态恒为 200，结果只看响应体的 code。
 */

/** 读取 JSON 请求体并校验；空体、非 JSON、字段不合法一律参数错误。 */
export async function readBody<T>(context: Context, schema: z.ZodType<T>): Promise<T> {
  const body: unknown = await context.req.json().catch(() => undefined);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new BoardError(GENERAL_RES_CODE.PARAM_ERROR, z.prettifyError(parsed.error));
  }
  return parsed.data;
}

/**
 * 统一响应包装：路由返回 `ApiResult.success`，异常由 `app.onError(ApiResult.failure)` 统一处理。
 * 对应 task-flow-server 的 ResponseInterceptor 与 HttpExceptionFilter。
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
