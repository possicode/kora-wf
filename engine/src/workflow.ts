import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { z } from "zod";
import {
  type NodeRunState,
  type RunState,
  type Workflow,
  type WorkflowNode,
  type WorkflowSummary,
  runStateSchema,
  workflowSchema,
} from "./types.js";

const WORKFLOW_NAME = /^[a-z][a-z0-9-]*$/;

const WORKFLOW_DIRECTORY = [".agents", "skills", "workflow", "workflows"];
export const WORKFLOW_DIRECTORY_LABEL = WORKFLOW_DIRECTORY.join("/");

export function workflowDirectory(projectRoot: string): string {
  return path.join(projectRoot, ...WORKFLOW_DIRECTORY);
}

const workflowSummarySchema = z.object({
  id: z.string().regex(WORKFLOW_NAME),
  description: z.string().optional(),
});

function sha256(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

export async function listWorkflows(projectRoot: string): Promise<WorkflowSummary[]> {
  const directory = workflowDirectory(projectRoot);
  if (!existsSync(directory)) return [];

  const names = (await readdir(directory))
    .filter((file) => file.endsWith(".yaml"))
    .map((file) => file.slice(0, -".yaml".length))
    .filter((name) => WORKFLOW_NAME.test(name))
    .sort();

  const summaries: WorkflowSummary[] = [];
  for (const name of names) {
    try {
      const source = await readFile(path.join(directory, `${name}.yaml`), "utf8");
      const summary = workflowSummarySchema.parse(YAML.parse(source));
      if (summary.id !== name) continue;
      summaries.push({
        id: summary.id,
        ...(summary.description ? { description: summary.description } : {}),
      });
    } catch {
      // 跳过无法解析的文件，避免单个坏工作流阻断整个清单
    }
  }
  return summaries;
}

export async function loadWorkflow(
  projectRoot: string,
  workflowName: string,
): Promise<{ workflow: Workflow; digest: string }> {
  if (!WORKFLOW_NAME.test(workflowName)) {
    throw new Error(`Invalid workflow name: ${workflowName}`);
  }

  const filePath = path.join(
    projectRoot,
    ...WORKFLOW_DIRECTORY,
    `${workflowName}.yaml`,
  );
  if (!existsSync(filePath)) {
    throw new Error(
      `Workflow not found: ${WORKFLOW_DIRECTORY_LABEL}/${workflowName}.yaml`,
    );
  }

  const source = await readFile(filePath, "utf8");
  const parsed = workflowSchema.parse(YAML.parse(source));
  if (parsed.id !== workflowName) {
    throw new Error(`Workflow id "${parsed.id}" does not match file name "${workflowName}"`);
  }

  validateWorkflowGraph(parsed);
  validateSkills(projectRoot, parsed);
  return { workflow: parsed, digest: sha256(source) };
}

const topologicalCache = new WeakMap<Workflow, WorkflowNode[]>();

export function topologicalNodes(workflow: Workflow): WorkflowNode[] {
  const cached = topologicalCache.get(workflow);
  if (cached) return cached;

  const nodes = new Map(workflow.nodes.map((node) => [node.id, node]));
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const ordered: WorkflowNode[] = [];

  const visit = (nodeId: string): void => {
    if (visited.has(nodeId)) return;
    if (visiting.has(nodeId)) {
      throw new Error(`Workflow contains a dependency cycle at node "${nodeId}"`);
    }

    const node = nodes.get(nodeId);
    if (!node) throw new Error(`Unknown node: ${nodeId}`);

    visiting.add(nodeId);
    for (const dependency of node.needs) visit(dependency);
    visiting.delete(nodeId);
    visited.add(nodeId);
    ordered.push(node);
  };

  for (const node of workflow.nodes) visit(node.id);
  topologicalCache.set(workflow, ordered);
  return ordered;
}

export function downstreamNodes(workflow: Workflow, nodeId: string): WorkflowNode[] {
  const dependents = new Map<string, string[]>();
  for (const node of workflow.nodes) {
    for (const dependency of node.needs) {
      const list = dependents.get(dependency) ?? [];
      list.push(node.id);
      dependents.set(dependency, list);
    }
  }

  const affected = new Set<string>();
  const stack = [...(dependents.get(nodeId) ?? [])];
  while (stack.length > 0) {
    const id = stack.pop() as string;
    if (affected.has(id)) continue;
    affected.add(id);
    stack.push(...(dependents.get(id) ?? []));
  }

  return topologicalNodes(workflow).filter((node) => affected.has(node.id));
}

function validateWorkflowGraph(workflow: Workflow): void {
  const ids = new Set<string>();
  for (const node of workflow.nodes) {
    if (ids.has(node.id)) throw new Error(`Duplicate node id: ${node.id}`);
    ids.add(node.id);
  }

  for (const node of workflow.nodes) {
    for (const dependency of node.needs) {
      if (!ids.has(dependency)) {
        throw new Error(`Node "${node.id}" depends on unknown node "${dependency}"`);
      }
    }
  }

  topologicalNodes(workflow);
}

function validateSkills(projectRoot: string, workflow: Workflow): void {
  for (const node of workflow.nodes) {
    const skillPath = path.join(projectRoot, ".agents", "skills", node.skill, "SKILL.md");
    if (!existsSync(skillPath)) {
      throw new Error(`Node "${node.id}" references missing skill "${node.skill}"`);
    }
  }
}

export function parseWorkflowParams(
  workflow: Workflow,
  tokens: string[],
): Record<string, unknown> {
  const supplied = new Map<string, string>();

  for (const token of tokens) {
    const separator = token.indexOf("=");
    if (separator <= 0) {
      throw new Error(`Invalid parameter "${token}". Use key=value.`);
    }

    const key = token.slice(0, separator);
    const value = token.slice(separator + 1);
    if (!(key in workflow.params)) {
      throw new Error(`Unknown parameter: ${key}`);
    }
    if (supplied.has(key)) {
      throw new Error(`Duplicate parameter: ${key}`);
    }
    supplied.set(key, value);
  }

  const result: Record<string, unknown> = {};
  for (const [key, spec] of Object.entries(workflow.params)) {
    const raw = supplied.get(key);
    if (raw === undefined) {
      if (spec.default !== undefined) {
        result[key] = normalizeDefault(key, spec.type, spec.default);
        continue;
      }
      if (spec.required) throw new Error(`Missing required parameter: ${key}`);
      result[key] = spec.type === "boolean" ? false : spec.type === "number" ? 0 : "";
      continue;
    }
    result[key] = coerceParam(key, spec.type, raw);
  }

  return result;
}

function normalizeDefault(
  key: string,
  type: "string" | "number" | "boolean" | "path",
  value: unknown,
): unknown {
  if (type === "path" && typeof value === "string") return path.resolve(value);
  if (type === "number" && typeof value === "number") return value;
  if (type === "boolean" && typeof value === "boolean") return value;
  if (type === "string" && typeof value === "string") return value;
  throw new Error(`Invalid default for parameter "${key}"`);
}

function coerceParam(
  key: string,
  type: "string" | "number" | "boolean" | "path",
  raw: string,
): unknown {
  if (type === "number") {
    const value = Number(raw);
    if (!Number.isFinite(value)) throw new Error(`Parameter "${key}" must be a number`);
    return value;
  }
  if (type === "boolean") {
    if (raw === "true") return true;
    if (raw === "false") return false;
    throw new Error(`Parameter "${key}" must be true or false`);
  }
  if (type === "path") return path.resolve(raw);
  return raw;
}

export function resolveInputs(
  inputs: Record<string, unknown>,
  state: RunState,
  runDir: string,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(inputs).map(([key, value]) => [
      key,
      resolveTemplate(value, state, runDir),
    ]),
  );
}

function resolveTemplate(
  value: unknown,
  state: RunState,
  runDir: string,
): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => resolveTemplate(item, state, runDir));
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        resolveTemplate(item, state, runDir),
      ]),
    );
  }
  if (typeof value !== "string") return value;

  const exact = value.match(/^\$\{(.+)\}$/);
  if (exact?.[1]) {
    return getTemplateValue(exact[1], state, runDir);
  }

  return value.replace(/\$\{([^}]+)\}/g, (_match, expression: string) => {
    const resolved = getTemplateValue(expression, state, runDir);
    return typeof resolved === "string" ? resolved : JSON.stringify(resolved);
  });
}

function getTemplateValue(
  expression: string,
  state: RunState,
  runDir: string,
): unknown {
  const segments = expression.split(".");
  if (segments[0] === "params" && segments[1]) {
    return getNested(state.params, segments.slice(1), expression);
  }
  if (
    segments[0] === "nodes" &&
    segments[1] &&
    segments[2] === "outputs" &&
    segments[3]
  ) {
    const nodeId = segments[1];
    const outputName = segments[3];
    const output = state.nodes[nodeId]?.outputs[outputName];
    if (!output) throw new Error(`Input references missing output: ${expression}`);
    return path.join(runDir, output.path);
  }
  throw new Error(`Unknown workflow input expression: ${expression}`);
}

function getNested(value: unknown, segments: string[], expression: string): unknown {
  if (segments.length === 0) return value;
  let current = value;
  for (const segment of segments) {
    if (!current || typeof current !== "object" || !(segment in current)) {
      throw new Error(`Unknown workflow input expression: ${expression}`);
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

export async function loadRunState(runDir: string): Promise<RunState> {
  return runStateSchema.parse(JSON.parse(await readFile(path.join(runDir, "run.json"), "utf8")));
}

export function nodeState(state: RunState, nodeId: string): NodeRunState {
  const value = state.nodes[nodeId];
  if (!value) throw new Error(`Run state has no node: ${nodeId}`);
  return value;
}
