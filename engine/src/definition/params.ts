import YAML from "yaml";
import { EngineError, ErrorCode } from "../protocol/errors.js";
import { type JsonObject, type JsonValue, jsonValueSchema } from "../protocol/json.js";
import type { ParamSpec, Workflow } from "./schema.js";

/**
 * 解析工作流参数：传入值优先，其次 default，都没有且 required 则报错；未声明的传入值忽略。
 * 字符串形式的传入值按 default 的类型解析，规则只看声明、不关心来源。
 */
export function resolveWorkflowParams(workflow: Workflow, supplied: JsonObject = {}): JsonObject {
  const params: JsonObject = {};
  for (const [key, spec] of Object.entries(workflow.params)) {
    const suppliedValue = supplied[key];
    if (suppliedValue !== undefined) {
      params[key] = parseSuppliedValue(key, suppliedValue, spec);
    } else if (spec.default !== undefined) {
      params[key] = structuredClone(spec.default);
    } else if (spec.required) {
      throw invalidParam(`Missing required parameter: ${key}`);
    }
  }
  return params;
}

function parseSuppliedValue(key: string, value: JsonValue, spec: ParamSpec): JsonValue {
  if (typeof value !== "string") return value;

  switch (typeof spec.default) {
    case "string":
      return value;
    case "number":
      return parseNumber(key, value);
    case "boolean":
      return parseBoolean(key, value);
    default:
      // 没有默认值，或默认值为对象 / 数组 / null：按 JSON 兼容的 YAML 解析。
      return parseYaml(key, value);
  }
}

function parseNumber(key: string, value: string): number {
  const parsed = Number(value);
  if (value.trim() === "" || !Number.isFinite(parsed)) {
    throw invalidParam(`Parameter "${key}" must be a number`);
  }
  return parsed;
}

function parseBoolean(key: string, value: string): boolean {
  if (value === "true") return true;
  if (value === "false") return false;
  throw invalidParam(`Parameter "${key}" must be true or false`);
}

function parseYaml(key: string, value: string): JsonValue {
  let parsed: unknown;
  try {
    parsed = YAML.parse(value);
  } catch {
    throw invalidParam(`Parameter "${key}" must be valid YAML`);
  }
  const result = jsonValueSchema.safeParse(parsed);
  if (!result.success) throw invalidParam(`Parameter "${key}" must be JSON-compatible`);
  return result.data;
}

function invalidParam(message: string): EngineError {
  return new EngineError(ErrorCode.INVALID_INPUT, message);
}
