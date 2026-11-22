import type {
  BranchScope,
  Workflow,
  WorkflowNode,
} from "../types.js";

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

export function validateWorkflowGraph(workflow: Workflow): void {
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
