import { EngineError, ErrorCode } from "../protocol/errors.js";
import {
  dominators,
  findNode,
  nodesReachingEnd,
  reachableFromEntry,
  successorTargets,
} from "./graph.js";
import { END, type Workflow, type WorkflowNode } from "./schema.js";
import { type TemplateReference, templateOccurrences } from "./templates.js";

/**
 * 加载期校验（schema 之后）：
 * 1. 节点 id 唯一，出边目标存在；
 * 2. 所有节点从入口可达；
 * 3. 所有节点都能到达终点，排除只能空转的环；
 * 4. 每处模板引用合法（见 checkReference）。
 */
export function validateWorkflow(workflow: Workflow): void {
  checkUniqueIds(workflow);
  checkEdgeTargets(workflow);
  checkReachable(workflow);
  checkCanEnd(workflow);
  checkReferences(workflow);
}

function invalid(message: string): EngineError {
  return new EngineError(ErrorCode.WORKFLOW_INVALID, message);
}

function checkUniqueIds(workflow: Workflow): void {
  const seen = new Set<string>();
  for (const node of workflow.nodes) {
    if (seen.has(node.id)) throw invalid(`Duplicate node id: ${node.id}`);
    seen.add(node.id);
  }
}

function checkEdgeTargets(workflow: Workflow): void {
  for (const node of workflow.nodes) {
    for (const target of successorTargets(node)) {
      if (target !== END && !findNode(workflow, target)) {
        throw invalid(`Node "${node.id}" points to unknown node "${target}"`);
      }
    }
  }
}

function checkReachable(workflow: Workflow): void {
  const reached = reachableFromEntry(workflow);
  const unreachable = workflow.nodes.filter((node) => !reached.has(node.id));
  if (unreachable.length > 0) {
    throw invalid(`Nodes are unreachable from the entry node: ${ids(unreachable)}`);
  }
}

function checkCanEnd(workflow: Workflow): void {
  const reaching = nodesReachingEnd(workflow);
  const trapped = workflow.nodes.filter((node) => !reaching.has(node.id));
  if (trapped.length > 0) {
    throw invalid(`Nodes can never reach the end of the workflow: ${ids(trapped)}`);
  }
}

function checkReferences(workflow: Workflow): void {
  const dominatorsByNode = dominators(workflow);
  for (const node of workflow.nodes) {
    const nodeDominators = dominatorsByNode.get(node.id) ?? new Set<string>();
    for (const occurrence of templateOccurrences(node.inputs)) {
      const { reference } = occurrence;
      if (!reference) {
        throw invalid(`Node "${node.id}" input has unknown expression: \${${occurrence.raw}}`);
      }
      if (reference.optional && !occurrence.whole) {
        throw invalid(
          `Node "${node.id}" optional reference \${${reference.expression}} must be the whole input value`,
        );
      }
      checkReference(workflow, node, nodeDominators, reference);
    }
  }
}

/**
 * - 参数：已声明；必需引用的参数必须 required 或有 default（保证运行时一定有值）。
 * - 产物：节点与产物已声明；必需引用不能指向自身、不能指向可选产物，
 *   且被引用节点必须支配消费节点（保证消费时一定已完成过）。
 */
function checkReference(
  workflow: Workflow,
  node: WorkflowNode,
  nodeDominators: ReadonlySet<string>,
  reference: TemplateReference,
): void {
  const where = `Node "${node.id}" input \${${reference.expression}}`;
  switch (reference.kind) {
    case "param": {
      const spec = workflow.params[reference.name];
      if (!spec) throw invalid(`${where} references unknown parameter "${reference.name}"`);
      if (!reference.optional && spec.required !== true && !Object.hasOwn(spec, "default")) {
        throw invalid(`${where} references a parameter that may be absent; append "?"`);
      }
      return;
    }
    case "output": {
      const source = findNode(workflow, reference.node);
      if (!source) throw invalid(`${where} references unknown node "${reference.node}"`);
      const output = source.outputs[reference.output];
      if (!output) throw invalid(`${where} references an undeclared output`);
      if (reference.optional) return;
      if (source.id === node.id) {
        throw invalid(`${where} references its own output; append "?" to read the previous run`);
      }
      if (!output.required) throw invalid(`${where} references an optional output; append "?"`);
      if (!nodeDominators.has(source.id)) {
        throw invalid(
          `${where} references "${source.id}", which is not on every path to "${node.id}"; append "?"`,
        );
      }
      return;
    }
  }
}

function ids(nodes: readonly WorkflowNode[]): string {
  return nodes.map((node) => `"${node.id}"`).join(", ");
}
