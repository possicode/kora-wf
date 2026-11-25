import YAML from "yaml";
import type { ParamSpec, Workflow } from "./schema.js";
import {
  type JsonObject,
  type JsonValue,
  jsonValueSchema,
} from "./values.js";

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

  for (const key of Object.keys(supplied)) {
    if (!Object.hasOwn(workflow.params, key)) {
      throw new Error(`Unknown parameter: ${key}`);
    }
  }
  return params;
}

function coerceParameterValue(
  key: string,
  rawValue: JsonValue,
  spec: ParamSpec,
): JsonValue {
  const hasDefault = Object.hasOwn(spec, "default");
  const defaultValue = spec.default;
  if (typeof rawValue !== "string" || typeof defaultValue === "string") {
    return rawValue;
  }

  if (hasDefault && typeof defaultValue === "number") {
    const value = Number(rawValue);
    if (!Number.isFinite(value)) {
      throw new Error(`Parameter "${key}" must be a number`);
    }
    return value;
  }

  if (hasDefault && typeof defaultValue === "boolean") {
    if (rawValue === "true") return true;
    if (rawValue === "false") return false;
    throw new Error(`Parameter "${key}" must be true or false`);
  }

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
