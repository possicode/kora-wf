/** 同 engine/src/run/layout.ts：run id 同时用作目录名，规则收紧以防路径穿越。 */
const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9-]*$/;

export function isRunId(value: unknown): value is string {
  return typeof value === "string" && RUN_ID.test(value);
}
