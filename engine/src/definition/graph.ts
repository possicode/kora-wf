import { END, type Workflow, type WorkflowNode } from "./schema.ts";

/**
 * 控制图的纯函数查询。图允许有环；END 是虚拟终点，无出边的节点视为指向 END。
 */

export function findNode(workflow: Workflow, nodeId: string): WorkflowNode | undefined {
  return workflow.nodes.find((node) => node.id === nodeId);
}

/** 入口固定为第一个节点；schema 保证 nodes 非空。 */
export function entryNode(workflow: Workflow): WorkflowNode {
  const entry = workflow.nodes[0];
  if (!entry) throw new Error(`Workflow "${workflow.id}" has no nodes`);
  return entry;
}

/** 节点的全部出边目标（可能含 END）。 */
export function successorTargets(node: WorkflowNode): string[] {
  if (node.next !== undefined) return [node.next];
  if (node.branch) return Object.values(node.branch);
  return [END];
}

/** 节点可选的分支键；没有分支为空。 */
export function branchKeys(node: WorkflowNode): string[] {
  return Object.keys(node.branch ?? {});
}

/** 从入口可达的节点。 */
export function reachableFromEntry(workflow: Workflow): Set<string> {
  const reached = new Set<string>();
  const stack = [entryNode(workflow).id];
  while (stack.length > 0) {
    const id = stack.pop() as string;
    if (reached.has(id)) continue;
    reached.add(id);
    const node = findNode(workflow, id);
    if (!node) continue;
    for (const target of successorTargets(node)) {
      if (target !== END) stack.push(target);
    }
  }
  return reached;
}

/** 能到达 END 的节点（沿反向边从 END 出发）。 */
export function nodesReachingEnd(workflow: Workflow): Set<string> {
  const predecessors = predecessorMap(workflow);
  const reaching = new Set<string>();
  const stack = [...(predecessors.get(END) ?? [])];
  while (stack.length > 0) {
    const id = stack.pop() as string;
    if (reaching.has(id)) continue;
    reaching.add(id);
    stack.push(...(predecessors.get(id) ?? []));
  }
  return reaching;
}

/**
 * 支配集：dom(n) = {n} ∪ ⋂ dom(p)，p 为 n 的前驱；入口只被自己支配。
 * 迭代到不动点，适用于有环图。调用方需先保证所有节点从入口可达。
 */
export function dominators(workflow: Workflow): Map<string, ReadonlySet<string>> {
  const entry = entryNode(workflow).id;
  const predecessors = predecessorMap(workflow);
  const allIds = workflow.nodes.map((node) => node.id);

  const result = new Map<string, Set<string>>();
  for (const id of allIds) result.set(id, id === entry ? new Set([id]) : new Set(allIds));

  let changed = true;
  while (changed) {
    changed = false;
    for (const id of allIds) {
      if (id === entry) continue;
      const next = intersectAll((predecessors.get(id) ?? []).map((p) => result.get(p)));
      next.add(id);
      if (!sameSet(result.get(id), next)) {
        result.set(id, next);
        changed = true;
      }
    }
  }
  return result;
}

/** 目标 → 前驱列表（含 END 的前驱）。 */
function predecessorMap(workflow: Workflow): Map<string, string[]> {
  const predecessors = new Map<string, string[]>();
  for (const node of workflow.nodes) {
    for (const target of successorTargets(node)) {
      const list = predecessors.get(target) ?? [];
      list.push(node.id);
      predecessors.set(target, list);
    }
  }
  return predecessors;
}

function intersectAll(sets: Array<ReadonlySet<string> | undefined>): Set<string> {
  const [first, ...rest] = sets;
  if (!first) return new Set();
  return new Set([...first].filter((value) => rest.every((set) => set?.has(value))));
}

function sameSet(a: ReadonlySet<string> | undefined, b: ReadonlySet<string>): boolean {
  if (!a || a.size !== b.size) return false;
  for (const value of a) if (!b.has(value)) return false;
  return true;
}
