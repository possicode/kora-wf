import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { z } from "zod";
import {
  type BranchScope,
  type NodeRunState,
  type ParamSpec,
  type RunState,
  type Workflow,
  type WorkflowNode,
  type WorkflowSummary,
  runStateSchema,
  workflowSchema,
} from "./types.js";

const WORKFLOW_NAME = /^[a-z][a-z0-9-]*$/;

export const WORKFLOW_DIRECTORY_LABEL = ".agents/skills/kora-wf/workflows";

export function workflowDirectory(skillRoot: string): string {
  return path.join(skillRoot, "workflows");
}

const workflowSummarySchema = z.object({
  id: workflowSchema.shape.id,
  description: workflowSchema.shape.description,
  params: workflowSchema.shape.params,
});

function sha256(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

export async function listWorkflows(skillRoot: string): Promise<WorkflowSummary[]> {
  const directory = workflowDirectory(skillRoot);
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
        params: structuredClone(summary.params),
      });
    } catch {
      // 跳过无法解析的文件，避免单个坏工作流阻断整个清单
    }
  }
  return summaries;
}

export async function loadWorkflow(
  skillRoot: string,
  workflowName: string,
): Promise<{ workflow: Workflow; digest: string }> {
  if (!WORKFLOW_NAME.test(workflowName)) {
    throw new Error(`Invalid workflow name: ${workflowName}`);
  }

  const filePath = path.join(workflowDirectory(skillRoot), `${workflowName}.yaml`);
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
  validateSkills(skillRoot, parsed);
  return { workflow: parsed, digest: sha256(JSON.stringify(parsed)) };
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
  const dependents = dependentNodes(workflow);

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

function dependentNodes(workflow: Workflow): Map<string, string[]> {
  const dependents = new Map<string, string[]>();
  for (const node of workflow.nodes) {
    for (const dependency of node.needs) {
      const list = dependents.get(dependency) ?? [];
      list.push(node.id);
      dependents.set(dependency, list);
    }
  }
  return dependents;
}

function reachableNodes(nodeId: string, dependents: Map<string, string[]>): Set<string> {
  const reachable = new Set<string>();
  const stack = [nodeId];
  while (stack.length > 0) {
    const current = stack.pop() as string;
    if (reachable.has(current)) continue;
    reachable.add(current);
    stack.push(...(dependents.get(current) ?? []));
  }
  return reachable;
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

  const dependents = dependentNodes(workflow);
  for (const source of workflow.nodes) {
    if (!source.routes) continue;

    const routeTargets = Object.values(source.routes);
    const uniqueTargets = new Set(routeTargets);
    if (uniqueTargets.size !== routeTargets.length) {
      throw new Error(`Node "${source.id}" routes must point to unique targets`);
    }

    const reachByTarget = new Map(
      routeTargets.map((target) => [
        target,
        reachableNodes(target, dependents),
      ]),
    );

    for (const [route, targetId] of Object.entries(source.routes)) {
      const target = workflow.nodes.find((node) => node.id === targetId);
      if (!target) {
        throw new Error(
          `Route "${route}" of node "${source.id}" points to unknown node "${targetId}"`,
        );
      }
      if (!target.needs.includes(source.id)) {
        throw new Error(
          `Route target "${targetId}" of node "${source.id}" must depend on "${source.id}"`,
        );
      }

      for (const otherTarget of routeTargets) {
        if (otherTarget === targetId) continue;
        if (reachByTarget.get(otherTarget)?.has(targetId)) {
          throw new Error(
            `Route target "${targetId}" of node "${source.id}" overlaps branch target "${otherTarget}"`,
          );
        }
      }
    }

    const directDependents = dependents.get(source.id) ?? [];
    for (const dependentId of directDependents) {
      const reachableFromRoutes = routeTargets.filter((target) =>
        reachByTarget.get(target)?.has(dependentId),
      ).length;
      if (reachableFromRoutes === 0) {
        throw new Error(
          `Node "${source.id}" has dependent "${dependentId}" outside every route branch`,
        );
      }
    }
  }

  topologicalNodes(workflow);
}

interface BranchAnalysis {
  scopes: ReadonlyMap<string, readonly BranchScope[]>;
  convergenceDecisions: ReadonlyMap<string, ReadonlySet<string>>;
}

const branchAnalysisCache = new WeakMap<Workflow, BranchAnalysis>();

/**
 * 对每个分支源分别计算 route 目标的后代集合。
 * 只从一个同级 route 可达的节点继承该 route 的 scope；
 * 从多个同级 route 可达的节点属于汇合节点，不继承独占 scope。
 */
export function branchScopes(
  workflow: Workflow,
): ReadonlyMap<string, readonly BranchScope[]> {
  return analyzeBranches(workflow).scopes;
}

/**
 * 当前节点由多个同级 route 目标共同到达时，返回这些分支源节点。
 * 只有这些 decision 才需要在节点依赖中按 route 分组判断。
 */
export function branchConvergenceDecisions(
  workflow: Workflow,
  nodeId: string,
): ReadonlySet<string> {
  return analyzeBranches(workflow).convergenceDecisions.get(nodeId) ?? new Set();
}

function analyzeBranches(workflow: Workflow): BranchAnalysis {
  const cached = branchAnalysisCache.get(workflow);
  if (cached) return cached;

  const result = new Map<string, BranchScope[]>(
    workflow.nodes.map((node) => [node.id, []]),
  );
  const convergenceDecisions = new Map<string, Set<string>>(
    workflow.nodes.map((node) => [node.id, new Set<string>()]),
  );
  const dependents = dependentNodes(workflow);

  for (const source of workflow.nodes) {
    if (!source.routes) continue;
    const routes = Object.entries(source.routes);
    const reachByTarget = new Map(
      routes.map(([, target]) => [
        target,
        reachableNodes(target, dependents),
      ]),
    );

    for (const [route, target] of routes) {
      const otherReachable = new Set<string>();
      for (const [otherRoute, otherTarget] of routes) {
        if (otherRoute === route) continue;
        for (const nodeId of reachByTarget.get(otherTarget) ?? []) {
          otherReachable.add(nodeId);
        }
      }

      for (const nodeId of reachByTarget.get(target) ?? []) {
        if (otherReachable.has(nodeId)) continue;
        result.get(nodeId)?.push({
          decision: source.id,
          route,
        });
      }
    }

    for (const node of workflow.nodes) {
      let reachableRouteCount = 0;
      for (const [, target] of routes) {
        if (reachByTarget.get(target)?.has(node.id)) {
          reachableRouteCount += 1;
        }
      }
      if (reachableRouteCount > 1) {
        convergenceDecisions.get(node.id)?.add(source.id);
      }
    }
  }

  const analysis = { scopes: result, convergenceDecisions };
  branchAnalysisCache.set(workflow, analysis);
  return analysis;
}

function validateSkills(skillRoot: string, workflow: Workflow): void {
  const skillsRoot = path.dirname(skillRoot);
  for (const node of workflow.nodes) {
    if (!existsSync(path.join(skillsRoot, node.skill, "SKILL.md"))) {
      throw new Error(`Node "${node.id}" references missing skill "${node.skill}"`);
    }
  }
}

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

export function resolveInputs(
  inputs: Record<string, unknown>,
  state: RunState,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(inputs).map(([key, value]) => [
      key,
      resolveTemplate(value, state),
    ]),
  );
}

function resolveTemplate(
  value: unknown,
  state: RunState,
): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => resolveTemplate(item, state));
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        resolveTemplate(item, state),
      ]),
    );
  }
  if (typeof value !== "string") return value;

  const exact = value.match(/^\$\{(.+)\}$/);
  if (exact?.[1]) {
    return getTemplateValue(exact[1], state);
  }

  return value.replace(/\$\{([^}]+)\}/g, (_match, expression: string) => {
    const resolved = getTemplateValue(expression, state);
    if (resolved === null && expression.startsWith("nodes.")) {
      throw new Error(
        `Cannot embed output from a skipped node in a string: ${expression}`,
      );
    }
    return typeof resolved === "string" ? resolved : JSON.stringify(resolved);
  });
}

function getTemplateValue(
  expression: string,
  state: RunState,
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
    const node = state.nodes[nodeId];
    const output = node?.outputs[outputName];
    if (!output) {
      if (node?.status === "skipped") return null;
      throw new Error(`Input references missing output: ${expression}`);
    }
    return output.path;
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
  return runStateSchema.parse(
    JSON.parse(await readFile(path.join(runDir, "run.json"), "utf8")),
  );
}

export function nodeState(state: RunState, nodeId: string): NodeRunState {
  const value = state.nodes[nodeId];
  if (!value) throw new Error(`Run state has no node: ${nodeId}`);
  return value;
}
