import { nodeState } from "../state.js";
import {
  type RunState,
  type Workflow,
  type WorkflowNode,
} from "../types.js";
import {
  branchConvergenceDecisions,
  branchScopes,
  topologicalNodes,
} from "../workflow/graph.js";

/**
 * 选出 continue 要执行的节点：优先沿用 run.json 中未完成的当前节点（保证中断后可续跑），
 * 否则按拓扑顺序取第一个依赖已满足的未完成节点。
 */
export function nodeToExecute(
  workflow: Workflow,
  state: RunState,
): WorkflowNode | undefined {
  if (state.current_node_id) {
    const node = workflow.nodes.find(
      (candidate) => candidate.id === state.current_node_id,
    );
    if (!node) throw new Error(`Run state has no node: ${state.current_node_id}`);
    if (isUnfinished(state, node.id)) return node;
  }

  return nextExecutableNode(workflow, state);
}

/** completed / failed / skipped 视为已结束。 */
function isUnfinished(state: RunState, nodeId: string): boolean {
  const status = nodeState(state, nodeId).status;
  return status !== "completed" && status !== "failed" && status !== "skipped";
}

type NodeDisposition =
  | { kind: "execute" }
  | { kind: "wait" }
  | { kind: "skip" };

function ownScopeDisposition(
  workflow: Workflow,
  state: RunState,
  node: WorkflowNode,
): NodeDisposition {
  let unresolved = false;
  for (const scope of branchScopes(workflow).get(node.id) ?? []) {
    const decision = nodeState(state, scope.decision);
    const selectedRoute = decision.route;
    if (!selectedRoute) {
      if (decision.status === "skipped") {
        return { kind: "skip" };
      }
      unresolved = true;
      continue;
    }
    if (selectedRoute !== scope.route) {
      return { kind: "skip" };
    }
  }
  return unresolved ? { kind: "wait" } : { kind: "execute" };
}

/**
 * 节点依赖的静态分类：与运行时状态无关，只取决于工作流结构。
 * plainDependencies 是无相关 branch scope 的普通依赖；
 * branchGroups 按 decision -> route -> 依赖列表 组织汇合分支依赖。
 */
interface DependencyPlan {
  plainDependencies: readonly string[];
  branchGroups: ReadonlyMap<string, ReadonlyMap<string, readonly string[]>>;
}

const dependencyPlanCache = new WeakMap<Workflow, Map<string, DependencyPlan>>();

function dependencyPlan(workflow: Workflow, node: WorkflowNode): DependencyPlan {
  let plans = dependencyPlanCache.get(workflow);
  if (!plans) {
    plans = new Map<string, DependencyPlan>();
    dependencyPlanCache.set(workflow, plans);
  }
  const cached = plans.get(node.id);
  if (cached) return cached;

  const nodeScopes = branchScopes(workflow);
  const convergenceDecisions = branchConvergenceDecisions(workflow, node.id);
  const plainDependencies: string[] = [];
  const branchGroups = new Map<string, Map<string, string[]>>();

  for (const dependencyId of node.needs) {
    let grouped = false;
    for (const scope of nodeScopes.get(dependencyId) ?? []) {
      if (!convergenceDecisions.has(scope.decision)) continue;
      grouped = true;
      const byRoute = branchGroups.get(scope.decision) ?? new Map<string, string[]>();
      const dependencies = byRoute.get(scope.route) ?? [];
      dependencies.push(dependencyId);
      byRoute.set(scope.route, dependencies);
      branchGroups.set(scope.decision, byRoute);
    }
    if (!grouped) plainDependencies.push(dependencyId);
  }

  const plan: DependencyPlan = { plainDependencies, branchGroups };
  plans.set(node.id, plan);
  return plan;
}

function dependencyDisposition(
  workflow: Workflow,
  state: RunState,
  node: WorkflowNode,
): NodeDisposition {
  const { plainDependencies, branchGroups } = dependencyPlan(workflow, node);

  for (const dependencyId of plainDependencies) {
    const dependency = nodeState(state, dependencyId);
    if (dependency.status === "completed") continue;
    if (dependency.status === "skipped") {
      return { kind: "skip" };
    }
    return { kind: "wait" };
  }

  for (const [decisionId, byRoute] of branchGroups) {
    const decision = nodeState(state, decisionId);
    if (decision.status === "skipped") {
      return { kind: "skip" };
    }
    const selectedRoute = decision.route;
    if (!selectedRoute) return { kind: "wait" };

    const selectedDependencies = byRoute.get(selectedRoute) ?? [];
    if (selectedDependencies.length === 0) {
      return { kind: "skip" };
    }
    for (const dependencyId of selectedDependencies) {
      const dependency = nodeState(state, dependencyId);
      if (dependency.status === "completed") continue;
      if (dependency.status === "skipped") {
        throw new Error(
          `Dependency "${dependencyId}" is skipped although "${decisionId}" selected route "${selectedRoute}"`,
        );
      }
      return { kind: "wait" };
    }

    for (const [route, dependencies] of byRoute) {
      if (route === selectedRoute) continue;
      for (const dependencyId of dependencies) {
        const dependency = nodeState(state, dependencyId);
        if (dependency.status === "completed") {
          throw new Error(
            `Dependency "${dependencyId}" is completed although "${decisionId}" selected route "${selectedRoute}"`,
          );
        }
        if (dependency.status !== "skipped") {
          return { kind: "wait" };
        }
      }
    }
  }

  return { kind: "execute" };
}

function nodeDisposition(
  workflow: Workflow,
  state: RunState,
  node: WorkflowNode,
): NodeDisposition {
  const scopeDisposition = ownScopeDisposition(workflow, state, node);
  if (scopeDisposition.kind !== "execute") return scopeDisposition;
  return dependencyDisposition(workflow, state, node);
}

function markNodeSkipped(state: RunState, nodeId: string): void {
  const node = nodeState(state, nodeId);
  node.status = "skipped";
  node.outputs = {};
  delete node.started_at;
  delete node.finished_at;
  delete node.question;
  delete node.error;
  delete node.route;
}

export function sweepSkippedNodes(workflow: Workflow, state: RunState): void {
  for (const node of topologicalNodes(workflow)) {
    if (nodeState(state, node.id).status !== "pending") continue;
    const disposition = nodeDisposition(workflow, state, node);
    if (disposition.kind === "skip") {
      markNodeSkipped(state, node.id);
    }
  }
}

/** 只选择可执行节点；分支跳过的状态传播由 sweepSkippedNodes 统一完成。 */
export function nextExecutableNode(
  workflow: Workflow,
  state: RunState,
): WorkflowNode | undefined {
  for (const node of topologicalNodes(workflow)) {
    if (nodeState(state, node.id).status !== "pending") continue;
    const disposition = nodeDisposition(workflow, state, node);
    if (disposition.kind === "execute") return node;
  }
  return undefined;
}

export function assertNodeCanRerun(
  workflow: Workflow,
  state: RunState,
  node: WorkflowNode,
): void {
  const scopeDisposition = ownScopeDisposition(workflow, state, node);
  if (scopeDisposition.kind === "skip") {
    throw new Error(
      `Cannot rerun node "${node.id}" because it is outside the selected branch`,
    );
  }
  const dependencies = dependencyDisposition(workflow, state, node);
  if (dependencies.kind === "skip") {
    throw new Error(
      `Cannot rerun node "${node.id}" because its branch dependencies are not active`,
    );
  }
  if (dependencies.kind === "wait") {
    const unmetDependencies = node.needs.filter((dependencyId) => {
      const status = nodeState(state, dependencyId).status;
      return status !== "completed" && status !== "skipped";
    });
    throw new Error(
      `Cannot rerun node "${node.id}" because dependencies are not completed: ${unmetDependencies.join(", ")}`,
    );
  }
}
