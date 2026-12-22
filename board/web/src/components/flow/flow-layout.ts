import dagre from "@dagrejs/dagre";
import { type Edge, type Node } from "@xyflow/react";
import type { NodeState, WorkflowDefinition, WorkflowNode } from "@possicode/kora-wf-board-contract";

/** 画图用的纯函数：边生成、回边识别、dagre 布局与节点尺寸估算。 */

const END_ID = "__end__";
const END = "$end";
const NODE_HEIGHT = 32;
const NODE_MIN_WIDTH = 112;
/** 一行放不下就 truncate，不做两行卡片。 */
const NODE_MAX_WIDTH = 240;
const END_WIDTH = 56;
const END_HEIGHT = 32;

interface NodeProgress {
  done: number;
  total: number;
}

export type StepData = {
  node: WorkflowNode;
  state: NodeState | undefined;
  selected: boolean;
  /** 已产出的产物数 / 声明的产物数，卡片右侧显示 `done/total`。 */
  progress: NodeProgress;
  /** 只看定义（工作流详情）：不画状态标记与产物进度。 */
  definition: boolean;
};
export type StepFlowNode = Node<StepData, "step">;
type EndFlowNode = Node<Record<string, never>, "end">;
export type FlowNode = StepFlowNode | EndFlowNode;

type FlowEdgeData = {
  back: boolean;
  label?: string;
  laneX?: number;
  /** 共用出口/入口的横向段只在最内侧回边上绘制，外侧回边在相邻内侧车道起笔/收笔。 */
  trimStartX?: number;
  trimEndX?: number;
  /** 回边标签的纵向位置（flow 坐标），横向固定贴在本车道竖线右侧。 */
  labelY?: number;
};
export type FlowEdge = Edge<FlowEdgeData, "flow">;

interface FlowLayout {
  nodes: FlowNode[];
  edges: FlowEdge[];
}

export function nodeProgress(node: WorkflowNode, state: NodeState | undefined): NodeProgress {
  return {
    done: Object.keys(state?.outputs ?? {}).length,
    total: Object.keys(node.outputs).length,
  };
}

/**
 * 中文按 13px、其余按 8px 估算，再夹到 [112, 240]。
 * 只用于给 dagre 估算列宽与间距；卡片实际宽度由内容自适应（见 StepNode）。
 */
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
 * 节点宽度由内容自适应，这里只给出顶部中点的位置，配合 ReactFlow 的
 * `nodeOrigin: [0.5, 0]` 让不同宽度的卡片按同一中轴对齐。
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

  for (const node of workflow.nodes) {
    graph.setNode(node.id, { width: estimateWidth(node), height: NODE_HEIGHT });
  }
  if (hasEnd) graph.setNode(END_ID, { width: END_WIDTH, height: END_HEIGHT });
  for (const edge of edges) {
    if (!edge.data?.back) graph.setEdge(edge.source, edge.target);
  }
  dagre.layout(graph);

  const positionOf = (id: string, height: number) => {
    const { x, y } = graph.node(id) as { x: number; y: number };
    return { x, y: y - height / 2 };
  };

  // 所有回边车道共用同一条基准线：全部节点（含结束节点）估算右边缘的最右值，
  // 这样嵌套循环的外层车道一定在内层右侧，不会因节点宽度不同而反超、交叉。
  let maxRight = -Infinity;
  for (const node of workflow.nodes) {
    const { x } = graph.node(node.id) as { x: number; y: number };
    maxRight = Math.max(maxRight, x + estimateWidth(node) / 2);
  }
  if (hasEnd) {
    const { x } = graph.node(END_ID) as { x: number; y: number };
    maxRight = Math.max(maxRight, x + END_WIDTH / 2);
  }
  const centerYOf = (id: string) => (graph.node(id) as { y: number }).y;
  const rowYs = [...new Set(graph.nodes().map(centerYOf))].sort((a, b) => a - b);
  assignLanes(edges, centerYOf, maxRight + 4, rowYs);

  const nodes: FlowNode[] = workflow.nodes.map((node) => ({
    id: node.id,
    type: "step",
    position: positionOf(node.id, NODE_HEIGHT),
    data: {
      node,
      state: undefined,
      selected: false,
      progress: nodeProgress(node, undefined),
      definition: false,
    },
    style: { height: NODE_HEIGHT },
  }));
  if (hasEnd) {
    nodes.push({
      id: END_ID,
      type: "end",
      position: positionOf(END_ID, END_HEIGHT),
      data: {},
      style: { width: END_WIDTH, height: END_HEIGHT },
    });
  }
  return { nodes, edges };
}

/**
 * 回边车道：纵向范围重叠的回边不能共用同一条右侧侧槽，否则虚线叠在一起。
 * 按跨度从小到大分配车道，嵌套循环里短的走内侧、长的走外侧；
 * 纵向不重叠的回边可以共用同一车道。车道横坐标是绝对值（flow 坐标），
 * 由公共基准线向右依次外扩，每条车道右侧预留本车道最宽标签的位置。
 */
const LANE_PADDING = 16;
const LANE_GUTTER = 24;
/** 无标签车道之间的最小间距。 */
const LANE_GAP = 16;
/** 标签左缘距本车道竖线的距离。 */
export const LABEL_OFFSET = 4;
/** 标签右缘距外侧车道竖线的最小距离。 */
const LABEL_MARGIN = 6;

function assignLanes(edges: FlowEdge[], centerYOf: (id: string) => number, baseX: number, rowYs: number[]): void {
  const backEdges = edges
    .filter((edge) => edge.data?.back)
    .map((edge) => {
      const sourceY = centerYOf(edge.source);
      const targetY = centerYOf(edge.target);
      return {
        edge,
        sourceY,
        targetY,
        top: Math.min(sourceY, targetY) - LANE_PADDING,
        bottom: Math.max(sourceY, targetY) + LANE_PADDING,
      };
    })
    .sort((a, b) => a.bottom - a.top - (b.bottom - b.top) || a.edge.id.localeCompare(b.edge.id));

  const lanes: Array<Array<{ top: number; bottom: number }>> = [];
  const laneIndex = new Map<FlowEdge, number>();
  for (const { edge, top, bottom } of backEdges) {
    let lane = 0;
    while (lanes[lane]?.some((range) => range.top < bottom && top < range.bottom)) lane += 1;
    (lanes[lane] ??= []).push({ top, bottom });
    laneIndex.set(edge, lane);
  }

  // 标签统一贴在本车道竖线右侧，车道间距按本车道最宽的标签预留：
  // 标签既不会压到内侧车道和节点，也不会盖住外侧车道的竖线。
  const laneWidths = lanes.map(() => 0);
  for (const { edge } of backEdges) {
    const lane = laneIndex.get(edge)!;
    laneWidths[lane] = Math.max(laneWidths[lane]!, estimateLabelWidth(edge.data?.label));
  }
  const laneXs: number[] = [];
  let x = baseX + LANE_GUTTER;
  for (const width of laneWidths) {
    laneXs.push(x);
    x += Math.max(LANE_GAP, width > 0 ? LABEL_OFFSET + width + LABEL_MARGIN : 0);
  }
  for (const { edge, sourceY, targetY } of backEdges) {
    edge.data = {
      ...edge.data!,
      laneX: laneXs[laneIndex.get(edge)!]!,
      labelY: labelYOf(sourceY, targetY, rowYs),
    };
  }

  // 同一源节点的回边共用「节点右侧 → 最内车道」的横线，同一目标节点的回边共用
  // 「最内车道 → 节点右侧」的横线。两条虚线相位不同，叠画会互相补齐缺口而看似实线，
  // 所以外侧回边收在相邻内侧车道上，重叠段只画一次。
  const laneOf = (edge: FlowEdge): number => edge.data!.laneX!;
  for (const { edge } of backEdges) {
    const laneX = laneOf(edge);
    const innerSources = backEdges.filter(
      (o) => o.edge !== edge && o.edge.source === edge.source && laneOf(o.edge) < laneX,
    );
    if (innerSources.length > 0) {
      edge.data = { ...edge.data!, trimStartX: Math.max(...innerSources.map((o) => laneOf(o.edge))) };
    }
    const innerTargets = backEdges.filter(
      (o) => o.edge !== edge && o.edge.target === edge.target && laneOf(o.edge) < laneX,
    );
    if (innerTargets.length > 0) {
      edge.data = { ...edge.data!, trimEndX: Math.max(...innerTargets.map((o) => laneOf(o.edge))) };
    }
  }

}

/** 标签 10px 字号：中文约 10px、其余约 6px（略往大估），再加左右 padding 8px。 */
function estimateLabelWidth(label: string | undefined): number {
  if (!label) return 0;
  let width = 8;
  for (const char of label) width += /[\u3000-\u9fff\uff00-\uffef]/.test(char) ? 10 : 6;
  return width;
}

/**
 * 回边标签的纵向位置：目标节点与其下一层节点之间的空隙中点。
 * 回边横线只出现在节点中心高度，空隙里不会有横线穿过；同车道的回边纵向区间互不重叠，
 * 标签落在本边区间内，也就不会与同车道其他标签相撞。
 * 自环或下一层越过源节点时退回源、目标中点。
 */
function labelYOf(sourceY: number, targetY: number, rowYs: number[]): number {
  if (Math.abs(sourceY - targetY) < 1) return sourceY - 8;
  const next = rowYs.find((y) => y > targetY + 1);
  if (next === undefined || next > sourceY + 1) return (sourceY + targetY) / 2;
  return (targetY + next) / 2;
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
