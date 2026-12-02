import type { Context } from "hono";
import { BoardError } from "../errors.js";
import { isRecord, type UnknownRecord } from "../json.js";

/** 读取 JSON 请求体；空体、非 JSON 或数组一律视为空对象，由各接口再校验字段。 */
export async function readJsonBody(c: Context): Promise<UnknownRecord> {
  const body: unknown = await c.req.json().catch(() => undefined);
  return isRecord(body) ? body : {};
}

/** 请求体字段不合法时统一抛 invalid_input。 */
export function invalidInput(message: string): never {
  throw new BoardError("invalid_input", message);
}
