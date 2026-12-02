import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { BoardError, isRecord, optionalString, requiredString, type UnknownRecord } from "./errors.js";
import type {
  JsonValue,
  OutputSpec,
  ParamSpec,
  WorkflowDefinition,
  WorkflowNode,
} from "./types.js";

/**
 * 工作流定义的读取。与 engine 是两份实现：这里只解析画图需要的字段，
 * 不做 engine 的完整校验（引用、可达性等），最终以 engine 为准。
 * 同一解析器也用于 run 内的 workflow.json 快照。
 */

/** 工作流 id，与文件名一致（同 engine）。 */
const WORKFLOW_NAME = /^[a-z][a-z0-9-]*$/;

export interface WorkflowListItem {
  id: string;
  description?: string;
  params: Record<string, ParamSpec>;
}

/** 列出工作流；单个文件解析失败或 id 与文件名不一致时跳过（同 engine 的 choose）。 */
export async function listWorkflows(dir: string): Promise<WorkflowListItem[]> {
  if (!existsSync(dir)) return [];
  const names = (await readdir(dir))
    .filter((file) => file.endsWith(".yaml"))
    .map((file) => file.slice(0, -".yaml".length))
    .filter((name) => WORKFLOW_NAME.test(name))
    .sort();

  const items: WorkflowListItem[] = [];
  for (const name of names) {
    try {
      const document: unknown = YAML.parse(await readFile(path.join(dir, `${name}.yaml`), "utf8"));
      if (!isRecord(document) || document.id !== name) continue;
      const fail = failWith(name);
      const description = optionalString(document, "description", fail);
      items.push({
        id: name,
        ...(description ? { description } : {}),
        params: parseParams(document.params, fail),
      });
    } catch {
      // 跳过无法解析的文件
    }
  }
  return items;
}

/** 按 id 读取工作流 YAML。 */
export async function loadWorkflow(dir: string, id: string): Promise<WorkflowDefinition> {
  if (!WORKFLOW_NAME.test(id)) {
    throw new BoardError("invalid_input", `Invalid workflow id: ${id}`);
  }
  const source = path.join(dir, `${id}.yaml`);
  if (!existsSync(source)) {
    throw new BoardError("not_found", `Workflow "${id}" not found in: ${dir}`);
  }
  let document: unknown;
  try {
    document = YAML.parse(await readFile(source, "utf8"));
  } catch (error) {
    throw new BoardError("workflow_invalid", `${source}: ${messageOf(error)}`);
  }
  const workflow = parseWorkflow(document, source);
  if (workflow.id !== id) {
    throw new BoardError(
      "workflow_invalid",
      `${source}: workflow id "${workflow.id}" does not match file name "${id}"`,
    );
  }
  return workflow;
}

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
    nodes: nodes.map((node: unknown, index: number) => parseNode(node, failWith(`${origin}: nodes[${index}]`))),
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

function parseParams(value: unknown, fail: (message: string) => never): Record<string, ParamSpec> {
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

function failWith(origin: string): (message: string) => never {
  return (message) => {
    throw new BoardError("workflow_invalid", `${origin}: ${message}`);
  };
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
