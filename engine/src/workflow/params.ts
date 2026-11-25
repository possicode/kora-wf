import YAML from "yaml";
import type { ParamSpec, Workflow } from "./schema.js";

export function resolveWorkflowParams(
  workflow: Workflow,
  supplied: Record<string, unknown> = {},
): Record<string, unknown> {
  const params: Record<string, unknown> = {};
  for (const [key, spec] of Object.entries(workflow.params)) {
    if (Object.hasOwn(supplied, key)) {
      params[key] = coerceParameterValue(key, supplied[key], spec);
      continue;
    }
    if (Object.hasOwn(spec, "default")) {
      params[key] = structuredClone(spec.default);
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
  rawValue: unknown,
  spec: ParamSpec,
): unknown {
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

  try {
    return YAML.parse(rawValue);
  } catch {
    throw new Error(`Parameter "${key}" must be valid YAML`);
  }
}
