import YAML from "yaml";
import { type JsonObject, type JsonValue, jsonValueSchema } from "../domain.js";
import type { ParamSpec, Workflow } from "./schema.js";

/**
 * 解析工作流参数：supplied 优先，其次 default，都没有且 required 则报错。
 * supplied 的值可以是已类型的 JSON 值，也可以是字符串；字符串按 default 声明的类型解析，
 * 规则只看声明、不关心来源（CLI、API 一视同仁）。
 */
export function resolveWorkflowParams(
  workflow: Workflow,
  supplied: JsonObject = {},
): JsonObject {
  const params: JsonObject = {};
  for (const [key, spec] of Object.entries(workflow.params)) {
    const suppliedValue = supplied[key];
    if (suppliedValue !== undefined) {
      params[key] = parseSuppliedValue(key, suppliedValue, spec);
      continue;
    }
    const defaultValue = spec.default;
    if (defaultValue !== undefined) {
      params[key] = structuredClone(defaultValue);
      continue;
    }
    if (spec.required) {
      throw new Error(`Missing required parameter: ${key}`);
    }
  }
  return params;
}

/** 字符串形式的参数值按 default 声明的类型解析；已是 JSON 值的原样返回。 */
function parseSuppliedValue(key: string, rawValue: JsonValue, spec: ParamSpec): JsonValue {
  if (typeof rawValue !== "string") return rawValue;

  switch (typeof spec.default) {
    case "string":
      return rawValue;
    case "number":
      return parseNumberParam(key, rawValue);
    case "boolean":
      return parseBooleanParam(key, rawValue);
    default:
      // 没有默认值，或默认值为对象 / 数组 / null：按 JSON 兼容的 YAML 解析。
      return parseYamlParam(key, rawValue);
  }
}

function parseNumberParam(key: string, rawValue: string): number {
  const value = Number(rawValue);
  if (!Number.isFinite(value)) {
    throw new Error(`Parameter "${key}" must be a number`);
  }
  return value;
}

function parseBooleanParam(key: string, rawValue: string): boolean {
  if (rawValue === "true") return true;
  if (rawValue === "false") return false;
  throw new Error(`Parameter "${key}" must be true or false`);
}

function parseYamlParam(key: string, rawValue: string): JsonValue {
  let parsed: unknown;
  try {
    parsed = YAML.parse(rawValue);
  } catch {
    throw new Error(`Parameter "${key}" must be valid YAML`);
  }
  const result = jsonValueSchema.safeParse(parsed);
  if (!result.success) {
    throw new Error(`Parameter "${key}" must be valid JSON-compatible YAML`);
  }
  return result.data;
}
