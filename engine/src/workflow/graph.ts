import { type TemplateReference, templateReferences } from "./inputs.js";
import type { Workflow, WorkflowNode } from "./schema.js";

/** 按 id 取节点；不存在即抛错。全引擎只有这一份实现。 */
export function nodeById(workflow: Workflow, nodeId: string): WorkflowNode {
  const node = workflow.nodes.find((candidate) => candidate.id === nodeId);
  if (!node) throw new Error(`Unknown node: ${nodeId}`);
  return node;
}

/** 控制图的一条有向边：从 source/node 指向 target；branchKey 仅分支出边携带。 */
export interface ControlEdge {
  target: string;
  branchKey?: string;
}

/** 控制图的一条入边：来自 source；branchKey 仅分支出边携带。 */
export interface IncomingEdge {
  source: string;
  branchKey?: string;
}

/**
 * 节点出边：next → 单条边；branch → 每个分支键一条边（携带 branchKey）；都不写 → 终点（无出边）。
 * 未来的 fork 在此追加「全部为并列出边」；调度器还需扩展为保存多个直接后继。
 */
export function successorEdges(node: WorkflowNode): ControlEdge[] {
  if (node.next !== undefined) return [{ target: node.next }];
  if (node.branch) {
    return Object.entries(node.branch).map(([branchKey, target]) => ({
      target,
      branchKey,
    }));
  }
  return [];
}

const incomingCache = new WeakMap<Workflow, Map<string, IncomingEdge[]>>();

/** 节点入边：反转全部出边得到；无入边者为起始节点。 */
export function incomingEdges(workflow: Workflow, nodeId: string): IncomingEdge[] {
  let incomingByTarget = incomingCache.get(workflow);
  if (!incomingByTarget) {
    incomingByTarget = new Map(workflow.nodes.map((node) => [node.id, []]));
    for (const source of workflow.nodes) {
      for (const edge of successorEdges(source)) {
        incomingByTarget.get(edge.target)?.push(
          edge.branchKey === undefined
            ? { source: source.id }
            : { source: source.id, branchKey: edge.branchKey },
        );
      }
    }
    incomingCache.set(workflow, incomingByTarget);
  }
  return incomingByTarget.get(nodeId) ?? [];
}

const topologicalCache = new WeakMap<Workflow, WorkflowNode[]>();

/**
 * Kahn 拓扑排序：每轮按工作流声明顺序取第一个入度为 0 且未发射的节点，保证顺序稳定可复现。
 * 发射不完全说明仍有节点入度不为 0，即存在环。
 */
export function topologicalNodes(workflow: Workflow): WorkflowNode[] {
  const cached = topologicalCache.get(workflow);
  if (cached) return cached;

  const inDegree = new Map<string, number>(workflow.nodes.map((node) => [node.id, 0]));
  for (const node of workflow.nodes) {
    for (const edge of successorEdges(node)) {
      inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1);
    }
  }

  const ordered: WorkflowNode[] = [];
  const emitted = new Set<string>();
  while (ordered.length < workflow.nodes.length) {
    const node = workflow.nodes.find(
      (candidate) => !emitted.has(candidate.id) && inDegree.get(candidate.id) === 0,
    );
    if (!node) throw new Error("Workflow control graph contains a cycle");
    emitted.add(node.id);
    ordered.push(node);
    for (const edge of successorEdges(node)) {
      inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) - 1);
    }
  }

  topologicalCache.set(workflow, ordered);
  return ordered;
}

/** 沿正向控制边从 nodeId 可达的下游节点（不含自身），按拓扑序返回，供重试重置使用。 */
export function downstreamNodes(workflow: Workflow, nodeId: string): WorkflowNode[] {
  const affected = new Set<string>();
  const stack = successorEdges(nodeById(workflow, nodeId)).map((edge) => edge.target);
  while (stack.length > 0) {
    const id = stack.pop() as string;
    if (affected.has(id)) continue;
    affected.add(id);
    stack.push(...successorEdges(nodeById(workflow, id)).map((edge) => edge.target));
  }
  return topologicalNodes(workflow).filter((node) => affected.has(node.id));
}

/** START 虚拟源的哨兵；真实节点 id 必以小写字母开头，空串不会与之冲突。 */
const START = "";

/**
 * 在「START 连接所有起始节点」的控制图上计算支配集（dominators）。
 * dom(n) = {n} ∪ (⋂ dom(p) for p in preds(n))，按拓扑序迭代到不动点。
 */
function dominators(workflow: Workflow): Map<string, Set<string>> {
  const nodeIds = workflow.nodes.map((node) => node.id);
  const predecessors = new Map<string, string[]>([[START, []]]);
  for (const id of nodeIds) predecessors.set(id, []);
  for (const node of workflow.nodes) {
    if (incomingEdges(workflow, node.id).length === 0) predecessors.get(node.id)?.push(START);
    for (const edge of successorEdges(node)) predecessors.get(edge.target)?.push(node.id);
  }

  const universe = new Set([START, ...nodeIds]);
  const dominatorsByNode = new Map<string, Set<string>>([[START, new Set([START])]]);
  for (const id of nodeIds) dominatorsByNode.set(id, new Set(universe));

  const order = topologicalNodes(workflow).map((node) => node.id);
  let changed = true;
  while (changed) {
    changed = false;
    for (const id of order) {
      let intersection: Set<string> | undefined;
      for (const predecessor of predecessors.get(id) ?? []) {
        const predecessorDominators = dominatorsByNode.get(predecessor) ?? new Set<string>();
        intersection = intersection
          ? new Set([...intersection].filter((value) => predecessorDominators.has(value)))
          : new Set(predecessorDominators);
      }
      const next = intersection ?? new Set<string>();
      next.add(id);
      if (!sameSet(dominatorsByNode.get(id) as Set<string>, next)) {
        dominatorsByNode.set(id, next);
        changed = true;
      }
    }
  }
  return dominatorsByNode;
}

function sameSet(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const value of a) if (!b.has(value)) return false;
  return true;
}

/**
 * 加载期校验：出边目标存在且 branch 目标唯一、控制图无环、单入口，
 * 以及 inputs 模板引用全部可解析：
 * - `${params.<name>}` 引用的参数已在 params 中声明；
 * - `${nodes.<id>.outputs.<name>}` 引用的节点与产物都已声明、不是节点自身，
 *   且该节点支配消费节点（执行时引用的上游产物一定已生成）。
 * next / branch 互斥与 branch ≥ 2、标识符与产物路径合法由 schema 保证。
 */
export function validateWorkflowGraph(workflow: Workflow): void {
  const nodesById = new Map<string, WorkflowNode>();
  for (const node of workflow.nodes) {
    if (nodesById.has(node.id)) throw new Error(`Duplicate node id: ${node.id}`);
    nodesById.set(node.id, node);
  }

  for (const node of workflow.nodes) {
    if (node.branch) {
      const targets = Object.values(node.branch);
      if (new Set(targets).size !== targets.length) {
        throw new Error(`Node "${node.id}" branch targets must be unique`);
      }
    }
    for (const edge of successorEdges(node)) {
      if (!nodesById.has(edge.target)) {
        throw new Error(`Node "${node.id}" points to unknown node "${edge.target}"`);
      }
    }
  }

  topologicalNodes(workflow);

  const entries = workflow.nodes.filter(
    (node) => incomingEdges(workflow, node.id).length === 0,
  );
  if (entries.length !== 1) {
    const found =
      entries.length === 0
        ? "none"
        : entries.map((node) => `"${node.id}"`).join(", ");
    throw new Error(
      `Workflow control graph must have exactly one entry node; found ${found}`,
    );
  }

  const dominatorsByNode = dominators(workflow);
  for (const node of workflow.nodes) {
    const nodeDominators = dominatorsByNode.get(node.id) ?? new Set<string>();
    for (const reference of templateReferences(node.inputs)) {
      switch (reference.kind) {
        case "param":
          assertParamReference(workflow, node, reference);
          break;
        case "output":
          assertOutputReference(nodesById, nodeDominators, node, reference);
          break;
      }
    }
  }
}

/** `${params.<name>}` 引用的参数必须在 params 中声明。 */
function assertParamReference(
  workflow: Workflow,
  node: WorkflowNode,
  reference: Extract<TemplateReference, { kind: "param" }>,
): void {
  if (!Object.hasOwn(workflow.params, reference.name)) {
    throw new Error(
      `Node "${node.id}" input references unknown parameter "${reference.name}"`,
    );
  }
}

/** `${nodes.<id>.outputs.<name>}` 引用的节点与产物都必须已声明，且该节点支配消费节点。 */
function assertOutputReference(
  nodesById: ReadonlyMap<string, WorkflowNode>,
  nodeDominators: ReadonlySet<string>,
  node: WorkflowNode,
  reference: Extract<TemplateReference, { kind: "output" }>,
): void {
  const dependency = reference.node;
  if (dependency === node.id) {
    throw new Error(
      `Node "${node.id}" input cannot reference its own output "${reference.output}"`,
    );
  }
  const source = nodesById.get(dependency);
  if (!source) {
    throw new Error(`Node "${node.id}" input references unknown node "${dependency}"`);
  }
  if (!Object.hasOwn(source.outputs, reference.output)) {
    throw new Error(
      `Node "${node.id}" input references undeclared output "${dependency}.${reference.output}"`,
    );
  }
  if (!nodeDominators.has(dependency)) {
    throw new Error(
      `Node "${node.id}" input references output of "${dependency}", which may be skipped or run after ${node.id}`,
    );
  }
}
