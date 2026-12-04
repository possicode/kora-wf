import type { Context } from "hono";
import { z } from "zod";
import { GENERAL_RES_CODE } from "@possicode/kora-wf-board-contract";
import { BoardError } from "../errors.ts";

/**
 * 请求边界：读取 JSON 请求体并按 schema 校验。
 * 空体、非 JSON、字段不合法一律参数错误，由 ApiResult.failure 统一成响应体。
 */
export async function readBody<T>(context: Context, schema: z.ZodType<T>): Promise<T> {
  const body: unknown = await context.req.json().catch(() => undefined);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new BoardError(GENERAL_RES_CODE.PARAM_ERROR, z.prettifyError(parsed.error));
  }
  return parsed.data;
}
