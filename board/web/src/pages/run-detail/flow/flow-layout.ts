import dagre from "@dagrejs/dagre";
import { type Edge, MarkerType, type Node } from "@xyflow/react";
import type { NodeState, WorkflowDefinition, WorkflowNode } from "@possicode/kora-wf-board-contract";

/** 画图用的纯函数：边生成、回边识别、dagre 布局与节点尺寸估算。 */

export const END_ID = "__end__";
const END = "$end";
const NODE_HEIGHT = 32;
const NODE_MIN_WIDTH = 112;
/** 一行放不下就 truncate，不做两行卡片。 */
const NODE_MAX_WIDTH = 240;
const END_WIDTH = 56;
const END_HEIGHT = 32;

export interface NodeProgress {
  done: number;
  total: number;
}

export type StepData = {
  node: WorkflowNode;
  state: NodeState | undefined;
  selected: boolean;
  /** 已产出的产物数 / 声明的产物数，卡片右侧显示 `done/total`。 */
  progress: NodeProgress;
};
export type StepFlowNode = Node<StepData, "step">;
export type EndFlowNode = Node<Record<string, never>, "end">;
export type FlowNode = StepFlowNode | EndFlowNode;

export type FlowEdgeData = { back: boolean; label?: string; active?: boolean };
export type FlowEdge = Edge<FlowEdgeData, "flow">;

export interface FlowLayout {
  nodes: FlowNode[];
  edges: FlowEdge[];
}

export function nodeProgress(node: WorkflowNode, state: NodeState | undefined): NodeProgress {
  return {
    done: Object.keys(state?.outputs ?? {}).length,
    total: Object.keys(node.outputs).length,
  };
}

/** 中文按 13px、其余按 8px 估算，再夹到 [112, 240]。 */
function estimateWidth(node: WorkflowNode): number {
  let text = 0;
  for (const char of node.name ?? node.id) {
    text += /[\u3000-\u9fff\uff00-\uffef]/.test(char) ? 13 : 8;
  }
  // 图标 12 + 左右 padding 16 + 三处 gap 18 + 状态标记 12
  const chrome = 58;
  // `done/total` 用 tabular-nums 10px，两位数字时约 31px，再加一个 gap
  const total = Object.keys(node.outputs).length;
  const progress = total > 0 ? 8 + (2 * String(total).length + 1) * 6 : 0;
  return Math.min(NODE_MAX_WIDTH, Math.max(NODE_MIN_WIDTH, chrome + text + progress));
}

/**
 * 自动布局：自上而下的单列主流程，只用前向边参与 dagre 排布。
 * 回边（指向定义顺序中不靠后的节点，如返工循环）走右侧侧槽并画成虚线，
 * 避免循环把主流程的分层拉乱。
 */
export function layoutWorkflow(workflow: WorkflowDefinition): FlowLayout {
  const { edges, hasEnd } = buildEdges(workflow);

  const graph = new dagre.graphlib.Graph();
  graph.setGraph({
    rankdir: "TB",
    nodesep: 56,
    ranksep: 72,
    edgesep: 20,
    marginx: 24,
    marginy: 24,
  });
  graph.setDefaultEdgeLabel(() => ({}));

  const sizes = new Map<string, { width: number; height: number }>();
  for (const node of workflow.nodes) {
    const size = { width: estimateWidth(node), height: NODE_HEIGHT };
    sizes.set(node.id, size);
    graph.setNode(node.id, size);
  }
  if (hasEnd) graph.setNode(END_ID, { width: END_WIDTH, height: END_HEIGHT });
  for (const edge of edges) {
    if (!edge.data?.back) graph.setEdge(edge.source, edge.target);
  }
  dagre.layout(graph);

  const positionOf = (id: string, size: { width: number; height: number }) => {
    const { x, y } = graph.node(id) as { x: number; y: number };
    return { x: x - size.width / 2, y: y - size.height / 2 };
  };

  const nodes: FlowNode[] = workflow.nodes.map((node) => {
    const size = sizes.get(node.id) ?? { width: NODE_MIN_WIDTH, height: NODE_HEIGHT };
    return {
      id: node.id,
      type: "step",
      position: positionOf(node.id, size),
      data: {
        node,
        state: undefined,
        selected: false,
        progress: nodeProgress(node, undefined),
      },
      style: { width: size.width, height: size.height },
    };
  });
  if (hasEnd) {
    nodes.push({
      id: END_ID,
      type: "end",
      position: positionOf(END_ID, { width: END_WIDTH, height: END_HEIGHT }),
      data: {},
      style: { width: END_WIDTH, height: END_HEIGHT },
    });
  }
  return { nodes, edges };
}

/** next / branch 展开成边；`$end` 统一指向唯一的结束节点。 */
function buildEdges(workflow: WorkflowDefinition): { edges: FlowEdge[]; hasEnd: boolean } {
  const order = new Map(workflow.nodes.map((node, index) => [node.id, index]));
  const edges: FlowEdge[] = [];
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
      type: "flow",
      sourceHandle: back ? "loop-out" : "out",
      targetHandle: back ? "loop-in" : "in",
      markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: "#94a3b8" },
      ...(label ? { label } : {}),
      data: { back, ...(label ? { label } : {}) },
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
