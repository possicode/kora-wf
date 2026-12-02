/** 未知 JSON / YAML 文档的轻量读取，解析失败由调用方提供的 fail 抛错。 */

export type UnknownRecord = Record<string, unknown>;

export function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 读必填字符串；缺失或类型不对时通过 fail 抛错。 */
export function requiredString(
  source: UnknownRecord,
  key: string,
  fail: (message: string) => never,
): string {
  const value = source[key];
  if (typeof value !== "string" || value === "") fail(`"${key}" must be a non-empty string`);
  return value;
}

/** 读可选字符串；存在但类型不对时抛错。 */
export function optionalString(
  source: UnknownRecord,
  key: string,
  fail: (message: string) => never,
): string | undefined {
  const value = source[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string") fail(`"${key}" must be a string`);
  return value;
}
