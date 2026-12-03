import dagre from "@dagrejs/dagre";
import { type Edge, MarkerType, type Node } from "@xyflow/react";
import type { NodeState, WorkflowDefinition, WorkflowNode } from "@possicode/kora-wf-board-contract";

/** 画图用的纯函数：边生成、回边识别、dagre 布局。 */

export const END_ID = "__end__";
const END = "$end";
const NODE_WIDTH = 200;
const NODE_HEIGHT = 64;
const END_SIZE = 48;

export type StepData = { node: WorkflowNode; state: NodeState | undefined; selected: boolean };
export type StepFlowNode = Node<StepData, "step">;
export type EndFlowNode = Node<Record<string, never>, "end">;
export type FlowNode = StepFlowNode | EndFlowNode;

export interface FlowLayout {
  nodes: FlowNode[];
  edges: Edge[];
}

/**
 * 自动布局：只用前向边参与 dagre 排布，回边（指向定义顺序中不靠后的节点，如返工循环）
 * 从节点底部绕回并画成虚线，避免循环打乱主流程的顺序。
 */
export function layoutWorkflow(workflow: WorkflowDefinition): FlowLayout {
  const { edges, hasEnd } = buildEdges(workflow);

  const graph = new dagre.graphlib.Graph();
  graph.setGraph({ rankdir: "LR", nodesep: 50, ranksep: 80 });
  graph.setDefaultEdgeLabel(() => ({}));
  for (const node of workflow.nodes) {
    graph.setNode(node.id, { width: NODE_WIDTH, height: NODE_HEIGHT });
  }
  if (hasEnd) graph.setNode(END_ID, { width: END_SIZE, height: END_SIZE });
  for (const edge of edges) {
    if (!edge.data?.back) graph.setEdge(edge.source, edge.target);
  }
  dagre.layout(graph);

  const positionOf = (id: string, width: number, height: number) => {
    const { x, y } = graph.node(id) as { x: number; y: number };
    return { x: x - width / 2, y: y - height / 2 };
  };

  const nodes: FlowNode[] = workflow.nodes.map((node) => ({
    id: node.id,
    type: "step",
    position: positionOf(node.id, NODE_WIDTH, NODE_HEIGHT),
    data: { node, state: undefined, selected: false },
  }));
  if (hasEnd) {
    nodes.push({
      id: END_ID,
      type: "end",
      position: positionOf(END_ID, END_SIZE, END_SIZE),
      data: {},
    });
  }
  return { nodes, edges };
}

/** next / branch 展开成边；`$end` 统一指向唯一的结束节点。 */
function buildEdges(workflow: WorkflowDefinition): { edges: Edge[]; hasEnd: boolean } {
  const order = new Map(workflow.nodes.map((node, index) => [node.id, index]));
  const edges: Edge[] = [];
  let hasEnd = false;

  const addEdge = (source: string, target: string, label?: string) => {
    const toEnd = target === END;
    if (toEnd) hasEnd = true;
    const targetId = toEnd ? END_ID : target;
    const back = !toEnd && (order.get(target) ?? Infinity) <= (order.get(source) ?? -1);
    edges.push({
      id: `${source}->${targetId}:${label ?? ""}`,
      source,
      target: targetId,
      sourceHandle: back ? "loop-out" : "out",
      targetHandle: back ? "loop-in" : "in",
      type: back ? "smoothstep" : "default",
      markerEnd: { type: MarkerType.ArrowClosed },
      style: back ? { strokeDasharray: "6 4" } : undefined,
      ...(label ? { label } : {}),
      data: { back },
    });
  };

  for (const node of workflow.nodes) {
    if (node.branch) {
      for (const [key, target] of Object.entries(node.branch)) addEdge(node.id, target, key);
    } else {
      addEdge(node.id, node.next ?? END);
    }
  }
  return { edges, hasEnd };
}
