import { BoardError } from "../errors.js";
import { isRecord, optionalString, requiredString, type UnknownRecord } from "../json.js";
import type {
  JsonValue,
  OutputSpec,
  ParamSpec,
  WorkflowDefinition,
  WorkflowNode,
} from "../types.js";

/**
 * 工作流定义的解析。与 engine 是两份实现：这里只解析画图需要的字段，
 * 不做 engine 的完整校验（引用、可达性等），最终以 engine 为准。
 * 同一解析器也用于 run 内的 workflow.json 快照。
 */

/** 解析工作流文档（YAML 或快照 JSON）；结构不符时抛 workflow_invalid。 */
export function parseWorkflow(document: unknown, origin: string): WorkflowDefinition {
  const fail = failWith(origin);
  if (!isRecord(document)) return fail("workflow must be an object");

  const id = requiredString(document, "id", fail);
  const description = optionalString(document, "description", fail);
  const nodes = document.nodes;
  if (!Array.isArray(nodes) || nodes.length === 0) {
    return fail(`"nodes" must be a non-empty array`);
  }

  return {
    id,
    ...(description ? { description } : {}),
    params: parseParams(document.params, fail),
    nodes: nodes.map((node: unknown, index: number) =>
      parseNode(node, failWith(`${origin}: nodes[${index}]`)),
    ),
  };
}

function parseNode(value: unknown, fail: (message: string) => never): WorkflowNode {
  if (!isRecord(value)) fail("node must be an object");
  const node: WorkflowNode = {
    id: requiredString(value, "id", fail),
    skill: requiredString(value, "skill", fail),
    outputs: parseOutputs(value.outputs, fail),
  };
  const name = optionalString(value, "name", fail);
  if (name) node.name = name;
  const next = optionalString(value, "next", fail);
  if (next) node.next = next;
  if (value.branch !== undefined) node.branch = parseBranch(value.branch, fail);
  if (value.max_visits !== undefined) {
    if (typeof value.max_visits !== "number") fail(`"max_visits" must be a number`);
    node.max_visits = value.max_visits;
  }
  return node;
}

function parseBranch(value: unknown, fail: (message: string) => never): Record<string, string> {
  if (!isRecord(value)) fail(`"branch" must be an object`);
  const branch: Record<string, string> = {};
  for (const [key, target] of Object.entries(value)) {
    if (typeof target !== "string") fail(`branch "${key}" must target a node id or $end`);
    branch[key] = target;
  }
  return branch;
}

function parseOutputs(value: unknown, fail: (message: string) => never): Record<string, OutputSpec> {
  if (value === undefined) return {};
  if (!isRecord(value)) fail(`"outputs" must be an object`);
  const outputs: Record<string, OutputSpec> = {};
  for (const [name, spec] of Object.entries(value)) {
    if (!isRecord(spec)) fail(`output "${name}" must be an object`);
    const type = spec.type ?? "file";
    if (type !== "file" && type !== "directory") fail(`output "${name}" has invalid type`);
    if (spec.required !== undefined && typeof spec.required !== "boolean") {
      fail(`output "${name}" required must be a boolean`);
    }
    outputs[name] = {
      path: requiredString(spec, "path", fail),
      type,
      required: spec.required !== false,
    };
  }
  return outputs;
}

/** 解析 params（YAML 与快照共用）；结构不符时通过 fail 抛错。 */
export function parseParams(
  value: unknown,
  fail: (message: string) => never,
): Record<string, ParamSpec> {
  if (value === undefined || value === null) return {};
  if (!isRecord(value)) fail(`"params" must be an object`);
  const params: Record<string, ParamSpec> = {};
  for (const [key, spec] of Object.entries(value)) {
    if (!isRecord(spec)) fail(`param "${key}" must be an object`);
    params[key] = readParam(spec, (message) => fail(`param "${key}": ${message}`));
  }
  return params;
}

function readParam(spec: UnknownRecord, fail: (message: string) => never): ParamSpec {
  const param: ParamSpec = {};
  if (Object.hasOwn(spec, "default")) param.default = spec.default as JsonValue;
  if (spec.required !== undefined) {
    if (typeof spec.required !== "boolean") fail(`"required" must be a boolean`);
    param.required = spec.required;
  }
  const description = optionalString(spec, "description", fail);
  if (description) param.description = description;
  return param;
}

/** 生成以 origin 为前缀的 workflow_invalid 抛出器。 */
export function failWith(origin: string): (message: string) => never {
  return (message) => {
    throw new BoardError("workflow_invalid", `${origin}: ${message}`);
  };
}
