import YAML from "yaml";
import { type JsonObject, type JsonValue, jsonValueSchema } from "../domain.js";
import type { ParamSpec, Workflow } from "./schema.js";

export function resolveWorkflowParams(
  workflow: Workflow,
  supplied: JsonObject = {},
): JsonObject {
  const params: JsonObject = {};
  for (const [key, spec] of Object.entries(workflow.params)) {
    const suppliedValue = supplied[key];
    if (suppliedValue !== undefined) {
      params[key] = coerceParameterValue(key, suppliedValue, spec);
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

function coerceParameterValue(
  key: string,
  rawValue: JsonValue,
  spec: ParamSpec,
): JsonValue {
  // 调用方直接传了类型化的值（非 CLI 字符串），无需转换。
  if (typeof rawValue !== "string") return rawValue;

  // CLI 传入的都是字符串，按默认值的类型转换。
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
