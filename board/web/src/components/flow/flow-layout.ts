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
const NODE_SEPARATION = 56;
/** 前向边与无关节点卡片之间的最小留白。 */
const FORWARD_EDGE_GAP = 12;
/** 前向标签与无关节点卡片之间的额外留白。 */
const FORWARD_LABEL_GAP = 10;
const FORWARD_LABEL_HALF_HEIGHT = 8;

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

/** 回边走哪一侧侧槽：默认右侧；右侧横线会穿过前向边 / 节点而左侧更干净时走左侧。 */
export type LoopSide = "left" | "right";

type FlowEdgeData = {
  back: boolean;
  label?: string;
  side?: LoopSide;
  laneX?: number;
  /** 共用出口/入口的横向段只在最内侧回边上绘制，外侧回边在相邻内侧车道起笔/收笔。 */
  trimStartX?: number;
  trimEndX?: number;
  /**
   * 回边端点相对节点中线的纵向偏移：同一节点同时有回边出口和入口时，
   * 两者在节点右侧上下错开，避免出入共用一段横线、看不出方向。
   */
  sourceOffsetY?: number;
  targetOffsetY?: number;
  /** 回边标签的纵向位置（flow 坐标），横向固定贴在本车道竖线外侧（右侧车道在右、左侧车道在左）。 */
  labelY?: number;
  /** 横线上的交叉标记：hop 向上拱起绕过，notch 向右断开让位。 */
  hMarks?: EdgeMark[];
  /** 竖线上的交叉标记：hop 向右拱起绕过，notch 向上断开让位。 */
  vMarks?: EdgeMark[];
};

/** 交叉标记：坐标是交叉点本身，横线按 y、竖线按 x 归位。 */
export interface EdgeMark {
  x: number;
  y: number;
  hop: boolean;
}

/** 跳线画在哪条线上：水平拱起（默认）或竖直拱起。 */
export type HopDirection = "horizontal" | "vertical";
export type FlowEdge = Edge<FlowEdgeData, "flow">;

interface FlowLayout {
  nodes: FlowNode[];
  edges: FlowEdge[];
}

interface LayoutBox {
  id: string;
  /** dagre 给出的卡片中心位置。 */
  x: number;
  y: number;
  width: number;
  height: number;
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
 * 回边（指向定义顺序中不靠后的节点，如返工循环）走侧槽并画成虚线（默认右侧，
 * 右侧横线会穿过主干时改走左侧，见 chooseLoopSides），避免循环把主流程的分层拉乱。
 * 节点宽度由内容自适应，这里只给出顶部中点的位置，配合 ReactFlow 的
 * `nodeOrigin: [0.5, 0]` 让不同宽度的卡片按同一中轴对齐。
 */
export function layoutWorkflow(workflow: WorkflowDefinition, hopDirection: HopDirection = "horizontal"): FlowLayout {
  const { edges, hasEnd } = buildEdges(workflow);

  const graph = new dagre.graphlib.Graph();
  graph.setGraph({
    rankdir: "TB",
    nodesep: NODE_SEPARATION,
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

  const boxes = new Map<string, LayoutBox>();
  for (const id of graph.nodes()) {
    const { x, y, width, height } = graph.node(id) as LayoutBox;
    boxes.set(id, { id, x, y, width, height });
  }
  clearStraightCorridors(boxes, edges);
  const positionOf = (id: string) => {
    const box = boxes.get(id)!;
    return { x: box.x, y: box.y - box.height / 2 };
  };

  // 同侧回边车道共用同一条基准线：全部节点（含结束节点）估算边缘的最外值，
  // 这样嵌套循环的外层车道一定在内层外侧，不会因节点宽度不同而反超、交叉。
  let maxRight = -Infinity;
  let minLeft = Infinity;
  for (const box of boxes.values()) {
    maxRight = Math.max(maxRight, box.x + box.width / 2);
    minLeft = Math.min(minLeft, box.x - box.width / 2);
  }
  const rightBase = maxRight + 4;
  const leftBase = minLeft - 4;
  chooseLoopSides(edges, boxes, rightBase + LANE_GUTTER, leftBase - LANE_GUTTER);
  const centerYOf = (id: string) => boxes.get(id)!.y;
  const rowYs = [...new Set([...boxes.values()].map((box) => box.y))].sort((a, b) => a - b);
  assignLanes(edges, "right", centerYOf, rightBase, rowYs, hopDirection);
  assignLanes(edges, "left", centerYOf, leftBase, rowYs, hopDirection);

  const nodes: FlowNode[] = workflow.nodes.map((node) => ({
    id: node.id,
    type: "step",
    position: positionOf(node.id),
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
      position: positionOf(END_ID),
      data: {},
      style: { width: END_WIDTH, height: END_HEIGHT },
    });
  }
  assignForwardHops(nodes, edges, hopDirection);
  return { nodes, edges };
}

/**
 * dagre 会用虚拟节点把跨层直连边绕到侧支旁，但实际前向边按源、目标中线绘制：
 * 两端同轴时就是一条穿过中间层的竖线。这里把这条线（以及中点标签）当作固定通道，
 * 将该行无关节点移到通道外侧；同侧多个节点被挤近时只向外恢复原间距。
 */
function clearStraightCorridors(boxes: Map<string, LayoutBox>, edges: FlowEdge[]): void {
  const originalX = new Map([...boxes.values()].map((box) => [box.id, box.x]));

  for (const edge of edges) {
    if (edge.data?.back) continue;
    const source = boxes.get(edge.source);
    const target = boxes.get(edge.target);
    if (!source || !target || Math.abs(source.x - target.x) >= 1) continue;

    const x = source.x;
    const top = source.y + source.height / 2;
    const bottom = target.y - target.height / 2;
    if (bottom <= top) continue;
    const labelWidth = estimateLabelWidth(edge.data?.label);
    const labelY = (top + bottom) / 2;

    for (const box of boxes.values()) {
      if (box.id === source.id || box.id === target.id) continue;
      const boxTop = box.y - box.height / 2;
      const boxBottom = box.y + box.height / 2;
      if (boxBottom <= top || boxTop >= bottom) continue;

      const overlapsLabel =
        labelWidth > 0 &&
        boxBottom > labelY - FORWARD_LABEL_HALF_HEIGHT &&
        boxTop < labelY + FORWARD_LABEL_HALF_HEIGHT;
      const clearance = Math.max(
        FORWARD_EDGE_GAP,
        overlapsLabel ? labelWidth / 2 + FORWARD_LABEL_GAP : 0,
      );
      const left = box.x - box.width / 2;
      const right = box.x + box.width / 2;
      if (right <= x - clearance || left >= x + clearance) continue;

      const leftX = x - clearance - box.width / 2;
      const rightX = x + clearance + box.width / 2;
      if (box.x < x - 0.5) {
        box.x = leftX;
      } else if (box.x > x + 0.5) {
        box.x = rightX;
      } else {
        const leftBlocked = rowHasNeighbor(boxes, box, leftX);
        const rightBlocked = rowHasNeighbor(boxes, box, rightX);
        if (leftBlocked !== rightBlocked) {
          box.x = leftBlocked ? rightX : leftX;
        } else {
          box.x =
            Math.abs(leftX - box.x) <= Math.abs(rightX - box.x) ? leftX : rightX;
        }
      }
    }
  }

  restoreRowSeparation(boxes, originalX);
}

/** 候选位置是否破坏同一行当前的最小节点间距；同侧节点随后还会整体外推。 */
function rowHasNeighbor(boxes: Map<string, LayoutBox>, self: LayoutBox, x: number): boolean {
  const left = x - self.width / 2;
  const right = x + self.width / 2;
  for (const other of boxes.values()) {
    if (other.id === self.id || Math.abs(other.y - self.y) >= 1) continue;
    if (right + NODE_SEPARATION > other.x - other.width / 2 && left < other.x + other.width / 2 + NODE_SEPARATION) {
      return true;
    }
  }
  return false;
}

/** 通道外移可能把同侧节点挤到一起；从原顺序向外恢复间距，不把它们推回通道。 */
function restoreRowSeparation(boxes: Map<string, LayoutBox>, originalX: Map<string, number>): void {
  const rows = new Map<number, LayoutBox[]>();
  for (const box of boxes.values()) {
    const row = rows.get(box.y) ?? [];
    row.push(box);
    rows.set(box.y, row);
  }

  for (const row of rows.values()) {
    const ordered = row.sort((left, right) => (originalX.get(left.id) ?? 0) - (originalX.get(right.id) ?? 0));
    for (let pass = 0; pass < ordered.length; pass += 1) {
      let changed = false;
      for (let index = 1; index < ordered.length; index += 1) {
        const left = ordered[index - 1]!;
        const right = ordered[index]!;
        const gap = right.x - right.width / 2 - (left.x + left.width / 2);
        const shortage = NODE_SEPARATION - gap;
        if (shortage <= 0) continue;
        const leftDelta = left.x - (originalX.get(left.id) ?? left.x);
        const rightDelta = right.x - (originalX.get(right.id) ?? right.x);
        if (rightDelta < 0 && leftDelta <= 0) {
          left.x -= shortage;
        } else if (leftDelta > 0 && rightDelta >= 0) {
          right.x += shortage;
        } else if (Math.abs(leftDelta) >= Math.abs(rightDelta)) {
          left.x -= shortage;
        } else {
          right.x += shortage;
        }
        changed = true;
      }
      if (!changed) break;
    }
  }
}

/**
 * 前向边交叉：主流程错位时中间要横跳一段（dagre 同层并列、下一层汇合就会出现），
 * 这段横线可能横穿另一条前向边的竖线。这里按节点位置还原正交几何，
 * 在交叉点记一对标记：水平模式横线拱起、竖线断开；竖直模式反过来。
 */
function assignForwardHops(nodes: FlowNode[], edges: FlowEdge[], direction: HopDirection): void {
  const boxes = new Map<string, { top: number; height: number; centerX: number }>();
  for (const node of nodes) {
    boxes.set(node.id, {
      top: node.position.y,
      height: node.type === "end" ? END_HEIGHT : NODE_HEIGHT,
      centerX: node.position.x,
    });
  }

  const spans = edges
    .filter((edge) => !edge.data?.back)
    .map((edge) => {
      const source = boxes.get(edge.source);
      const target = boxes.get(edge.target);
      if (!source || !target) return null;
      const sourceX = source.centerX;
      const sourceY = source.top + source.height;
      const targetX = target.centerX;
      const targetY = target.top;
      const midY = (sourceY + targetY) / 2;
      const jog = Math.abs(sourceX - targetX) >= 1;
      const verticals = jog
        ? [
            { x: sourceX, top: sourceY, bottom: midY },
            { x: targetX, top: midY, bottom: targetY },
          ]
        : [{ x: sourceX, top: sourceY, bottom: targetY }];
      return { edge, sourceX, targetX, midY, jog, verticals };
    })
    .filter((span) => span !== null);

  for (const self of spans) {
    if (!self.jog) continue;
    const low = Math.min(self.sourceX, self.targetX);
    const high = Math.max(self.sourceX, self.targetX);
    for (const other of spans) {
      if (other.edge === self.edge) continue;
      for (const vertical of other.verticals) {
        if (vertical.x > low && vertical.x < high && vertical.top < self.midY && self.midY < vertical.bottom) {
          markCrossing(self.edge, other.edge, { x: vertical.x, y: self.midY, hop: true }, direction);
        }
      }
    }
  }
}

/** 交叉点在两条边上各记一个标记：拱起的那条是 hop，让位的那条是 notch。 */
function markCrossing(horizontal: FlowEdge, vertical: FlowEdge, crossing: EdgeMark, direction: HopDirection): void {
  if (direction === "horizontal") {
    addMark(horizontal, "hMarks", crossing);
    addMark(vertical, "vMarks", { ...crossing, hop: false });
  } else {
    addMark(vertical, "vMarks", crossing);
    addMark(horizontal, "hMarks", { ...crossing, hop: false });
  }
}

function addMark(edge: FlowEdge, key: "hMarks" | "vMarks", mark: EdgeMark): void {
  edge.data = { ...edge.data!, [key]: [...(edge.data?.[key] ?? []), mark] };
}

/**
 * 回边选边：回边横线出现在源、目标节点中线高度，从节点一侧伸到侧槽车道。
 * 节点偏在主干一侧时（如分支并列的左侧节点），往右伸会横穿主干前向边、其标签乃至同行节点，
 * 甚至被标签盖住。这里按前向边真实正交几何统计两侧横线会撞到的障碍数，
 * 左侧严格更少才改走左侧，否则保持右侧，不影响原有单列布局。
 */
function chooseLoopSides(
  edges: FlowEdge[],
  boxes: Map<string, LayoutBox>,
  rightLaneX: number,
  leftLaneX: number,
): void {
  const verticals: Array<{ x: number; top: number; bottom: number }> = [];
  const horizontals: Array<{ y: number; low: number; high: number }> = [];
  const labels: Array<{ left: number; right: number; top: number; bottom: number }> = [];
  for (const edge of edges) {
    if (edge.data?.back) continue;
    const source = boxes.get(edge.source);
    const target = boxes.get(edge.target);
    if (!source || !target) continue;
    const sx = source.x;
    const sy = source.y + source.height / 2;
    const tx = target.x;
    const ty = target.y - target.height / 2;
    const midY = (sy + ty) / 2;
    if (Math.abs(sx - tx) < 1) {
      verticals.push({ x: sx, top: sy, bottom: ty });
    } else {
      verticals.push({ x: sx, top: sy, bottom: midY }, { x: tx, top: midY, bottom: ty });
      horizontals.push({ y: midY, low: Math.min(sx, tx), high: Math.max(sx, tx) });
    }
    const width = estimateLabelWidth(edge.data?.label);
    if (width > 0) {
      const cx = (sx + tx) / 2;
      labels.push({
        left: cx - width / 2,
        right: cx + width / 2,
        top: midY - FORWARD_LABEL_HALF_HEIGHT,
        bottom: midY + FORWARD_LABEL_HALF_HEIGHT,
      });
    }
  }

  /** 节点中线高度的一段横线会撞到多少障碍：前向边竖线 / 横段、前向标签、同行其他节点。 */
  const obstacles = (selfId: string, y: number, low: number, high: number): number => {
    let count = 0;
    for (const v of verticals) if (v.x > low && v.x < high && v.top < y && y < v.bottom) count += 1;
    for (const h of horizontals) if (Math.abs(h.y - y) < 1 && h.low < high && low < h.high) count += 1;
    for (const l of labels) if (l.top < y && y < l.bottom && l.left < high && low < l.right) count += 1;
    for (const box of boxes.values()) {
      if (box.id === selfId) continue;
      const top = box.y - box.height / 2;
      const bottom = box.y + box.height / 2;
      if (top < y && y < bottom && box.x - box.width / 2 < high && low < box.x + box.width / 2) count += 1;
    }
    return count;
  };
  const sideCost = (id: string, side: LoopSide): number => {
    const box = boxes.get(id);
    if (!box) return 0;
    return side === "right"
      ? obstacles(id, box.y, box.x + box.width / 2, rightLaneX)
      : obstacles(id, box.y, leftLaneX, box.x - box.width / 2);
  };

  for (const edge of edges) {
    if (!edge.data?.back) continue;
    const right = sideCost(edge.source, "right") + sideCost(edge.target, "right");
    const left = sideCost(edge.source, "left") + sideCost(edge.target, "left");
    const side: LoopSide = left < right ? "left" : "right";
    edge.data = { ...edge.data, side };
    if (side === "left") {
      edge.sourceHandle = "loop-out-left";
      edge.targetHandle = "loop-in-left";
    }
  }
}

/**
 * 回边车道：真正纵向交错（嵌套）的回边不能共用侧槽，否则虚线叠在一起；
 * 首尾相接的回边（一条的出口正是另一条的入口，如「审查退回实现」接「归档打回审查」）
 * 竖线在节点处被端口错开、互不重叠，可以共用同一条车道，侧槽间距也就不随循环条数变化，
 * 只有嵌套时才向外再开一条。按跨度从小到大分配车道，嵌套循环里短的走内侧、长的走外侧。
 * 车道横坐标是绝对值（flow 坐标），由同侧公共基准线向外依次外扩（右侧向右、左侧向左），
 * 只为纵向上会撞到的内侧标签预留宽度。
 */
const LANE_PADDING = 16;
const LANE_GUTTER = 24;
/** 无标签车道之间的最小间距。 */
const LANE_GAP = 16;
/** 标签左缘距本车道竖线的距离。 */
export const LABEL_OFFSET = 4;
/** 标签右缘距外侧车道竖线的最小距离。 */
const LABEL_MARGIN = 6;
/** 标签 10px 字号单行的半高（略往大估），用于判断标签与外侧车道是否纵向重叠。 */
const LABEL_HALF_HEIGHT = 8;

interface BackEdgeSpan {
  edge: FlowEdge;
  sourceY: number;
  targetY: number;
  /** 含端口余量的纵向占位，外侧车道据此为内侧标签让位。 */
  top: number;
  bottom: number;
  /** 竖线实际覆盖的节点行区间，用于判断两条回边能否共用车道。 */
  segTop: number;
  segBottom: number;
}

/**
 * 共用车道的前提：竖线段在纵向上不相交，且不共用出口或入口。
 * 同源 / 同目标的横向段落在同一高度，共用车道会叠画成一条半实线，必须分开。
 */
function laneConflict(left: BackEdgeSpan, right: BackEdgeSpan): boolean {
  if (left.edge.source === right.edge.source || left.edge.target === right.edge.target) return true;
  return left.segTop < right.segBottom && right.segTop < left.segBottom;
}

function assignLanes(
  edges: FlowEdge[],
  side: LoopSide,
  centerYOf: (id: string) => number,
  baseX: number,
  rowYs: number[],
  hopDirection: HopDirection,
): void {
  // 车道计算统一在「向外」坐标里做：右侧取 x，左侧取 -x，两侧共用同一套外扩规则
  const sign = side === "right" ? 1 : -1;
  const backEdges: BackEdgeSpan[] = edges
    .filter((edge) => edge.data?.back && (edge.data.side ?? "right") === side)
    .map((edge) => {
      const sourceY = centerYOf(edge.source);
      const targetY = centerYOf(edge.target);
      return {
        edge,
        sourceY,
        targetY,
        top: Math.min(sourceY, targetY) - LANE_PADDING,
        bottom: Math.max(sourceY, targetY) + LANE_PADDING,
        segTop: Math.min(sourceY, targetY),
        segBottom: Math.max(sourceY, targetY),
      };
    })
    .sort((a, b) => a.bottom - a.top - (b.bottom - b.top) || a.edge.id.localeCompare(b.edge.id));

  const lanes: BackEdgeSpan[][] = [];
  const laneIndex = new Map<FlowEdge, number>();
  for (const span of backEdges) {
    let lane = 0;
    while (lanes[lane]?.some((other) => laneConflict(span, other))) lane += 1;
    (lanes[lane] ??= []).push(span);
    laneIndex.set(span.edge, lane);
  }

  // 标签统一贴在本车道竖线外侧。外侧车道只为与自己纵向区间重叠的内侧标签让出宽度：
  // 标签既不会压到内侧车道和节点，也不会盖住外侧车道的竖线；
  // 纵向错开的标签不占横向空间，车道只保持最小间距，不会无谓地向外扩。
  const labels = lanes.map(() => [] as Array<{ top: number; bottom: number; width: number }>);
  for (const { edge, sourceY, targetY } of backEdges) {
    const labelY = labelYOf(sourceY, targetY, rowYs);
    edge.data = { ...edge.data!, labelY };
    const width = estimateLabelWidth(edge.data.label);
    if (width > 0) {
      labels[laneIndex.get(edge)!]!.push({ top: labelY - LABEL_HALF_HEIGHT, bottom: labelY + LABEL_HALF_HEIGHT, width });
    }
  }
  const laneOuts: number[] = [];
  for (let lane = 0; lane < lanes.length; lane += 1) {
    let out = lane === 0 ? sign * baseX + LANE_GUTTER : laneOuts[lane - 1]! + LANE_GAP;
    for (let inner = 0; inner < lane; inner += 1) {
      for (const label of labels[inner]!) {
        if (lanes[lane]!.some((range) => range.top < label.bottom && label.top < range.bottom)) {
          out = Math.max(out, laneOuts[inner]! + LABEL_OFFSET + label.width + LABEL_MARGIN);
        }
      }
    }
    laneOuts.push(out);
  }
  for (const { edge } of backEdges) {
    edge.data = { ...edge.data!, laneX: sign * laneOuts[laneIndex.get(edge)!]! };
  }

  // 同一源节点的回边共用「节点侧边 → 最内车道」的横线，同一目标节点的回边共用
  // 「最内车道 → 节点侧边」的横线。两条虚线相位不同，叠画会互相补齐缺口而看似实线，
  // 所以外侧回边收在相邻内侧车道上，重叠段只画一次。
  const outOf = (edge: FlowEdge): number => sign * edge.data!.laneX!;
  const innermost = (spans: BackEdgeSpan[]): number =>
    sign * Math.max(...spans.map((o) => outOf(o.edge)));
  for (const { edge } of backEdges) {
    const out = outOf(edge);
    const innerSources = backEdges.filter(
      (o) => o.edge !== edge && o.edge.source === edge.source && outOf(o.edge) < out,
    );
    if (innerSources.length > 0) {
      edge.data = { ...edge.data!, trimStartX: innermost(innerSources) };
    }
    const innerTargets = backEdges.filter(
      (o) => o.edge !== edge && o.edge.target === edge.target && outOf(o.edge) < out,
    );
    if (innerTargets.length > 0) {
      edge.data = { ...edge.data!, trimEndX: innermost(innerTargets) };
    }
  }

  assignPorts(backEdges, centerYOf);
  assignHops(backEdges, sign, hopDirection);
}

/**
 * 回边交叉：横线（出口或入口那一段）穿过内侧车道竖线时记一对标记，
 * 渲染阶段在交叉点画一个小半圆，像电路图一样表示两条线只是跨过、并不相连。
 * 默认横线向上拱、竖线断开让位；竖直模式反过来，竖线向右拱、横线断开。
 * 交点只在竖线内部才算：擦到端点属于同源横线分叉的拐角，不是交叉。
 * 只在同侧回边之间判断：左右两侧车道各在节点外侧，横线不会跨到另一侧。
 */
function assignHops(backEdges: BackEdgeSpan[], sign: number, direction: HopDirection): void {
  const geometry = backEdges.map(({ edge, sourceY, targetY }) => {
    const data = edge.data!;
    const fromY = sourceY + (data.sourceOffsetY ?? 0);
    const toY = targetY + (data.targetOffsetY ?? 0);
    return {
      edge,
      laneX: data.laneX!,
      sourceY: fromY,
      targetY: toY,
      top: Math.min(fromY, toY),
      bottom: Math.max(fromY, toY),
    };
  });

  for (const self of geometry) {
    for (const other of geometry) {
      if (other === self || sign * other.laneX >= sign * self.laneX) continue;
      for (const y of [self.sourceY, self.targetY]) {
        if (other.top < y && y < other.bottom) {
          markCrossing(self.edge, other.edge, { x: other.laneX, y, hop: true }, direction);
        }
      }
    }
  }
}

/** 出口、入口错开时各自偏离节点中线的距离；节点高 32，箭头仍落在卡片高度内。 */
const PORT_OFFSET = 6;

const mean = (values: number[]): number | undefined =>
  values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : undefined;

/**
 * 回边端口错开：节点同时是回边出口和入口时，把两者在右侧上下分开。
 * 另一端更靠上的一组放上方，更靠下的一组放下方（通常出口回到上游、入口来自下游）：
 * 上方横线经过的另一组车道只从下方端口往下延伸，下方横线同理，出入两组互不交叉。
 * 自环同时占出口和入口，因此天然被拆成上下两端，形成一个小矩形回环。
 * 同一角色（同为出口或同为入口）的回边仍共用一个端口，横线合并逻辑不变。
 */
function assignPorts(
  backEdges: Array<{ edge: FlowEdge; sourceY: number; targetY: number }>,
  centerYOf: (id: string) => number,
): void {
  const outs = new Map<string, Array<{ edge: FlowEdge; otherY: number }>>();
  const ins = new Map<string, Array<{ edge: FlowEdge; otherY: number }>>();
  for (const { edge, sourceY, targetY } of backEdges) {
    (outs.get(edge.source) ?? outs.set(edge.source, []).get(edge.source)!).push({ edge, otherY: targetY });
    (ins.get(edge.target) ?? ins.set(edge.target, []).get(edge.target)!).push({ edge, otherY: sourceY });
  }

  for (const [nodeId, outEdges] of outs) {
    const inEdges = ins.get(nodeId);
    if (!inEdges) continue;
    const y = centerYOf(nodeId);
    const others = (list: Array<{ edge: FlowEdge; otherY: number }>) =>
      list.filter(({ edge }) => edge.source !== edge.target).map(({ otherY }) => otherY);
    const outRef = mean(others(outEdges)) ?? y;
    const inRef = mean(others(inEdges)) ?? y;
    const outOffset = outRef <= inRef ? -PORT_OFFSET : PORT_OFFSET;
    for (const { edge } of outEdges) edge.data = { ...edge.data!, sourceOffsetY: outOffset };
    for (const { edge } of inEdges) edge.data = { ...edge.data!, targetOffsetY: -outOffset };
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
 * 自环的矩形回环上下各占 6px，标签直接落在节点中线，与回环垂直居中；
 * 下一层越过源节点时退回源、目标中点。
 */
function labelYOf(sourceY: number, targetY: number, rowYs: number[]): number {
  if (Math.abs(sourceY - targetY) < 1) return sourceY;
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
