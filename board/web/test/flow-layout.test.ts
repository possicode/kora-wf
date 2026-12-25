import { describe, expect, it } from "vitest";
import type { WorkflowDefinition, WorkflowNode } from "@possicode/kora-wf-board-contract";
import { type FlowEdge, type FlowNode, layoutWorkflow } from "../src/components/flow/flow-layout";

const forwardGap = (label: string | undefined): number => {
  if (!label) return 12;
  let width = 8;
  for (const char of label) width += /[\u3000-\u9fff\uff00-\uffef]/.test(char) ? 10 : 6;
  return Math.max(12, width / 2 + 10);
};

function node(
  id: string,
  name: string,
  edges: Pick<WorkflowNode, "next" | "branch">,
): WorkflowNode {
  return { id, name, skill: `kw-test-${id}`, ...edges, outputs: {} };
}

function orchestrate(): WorkflowDefinition {
  return {
    id: "orchestrate",
    params: {},
    nodes: [
      node("intake", "澄清目标", { next: "review" }),
      node("review", "审查目标", {
        branch: { gaps: "intake", direct: "design", source: "analyze" },
      }),
      node("analyze", "分析来源材料", { next: "design" }),
      node("design", "设计编排图", { next: "generate" }),
      node("generate", "生成定义与节点技能", { next: "validate" }),
      node("validate", "校验定义与技能", { branch: { passed: "install", fix: "generate" } }),
      node("install", "安装试用", { next: "debug" }),
      node("debug", "调试确认", {
        branch: { passed: "$end", issues: "design", requirements: "intake" },
      }),
    ],
  };
}

function boxOf(node: FlowNode) {
  const width =
    node.type === "end"
      ? 56
      : (() => {
          let text = 0;
          for (const char of node.data.node.name ?? node.data.node.id) {
            text += /[\u3000-\u9fff\uff00-\uffef]/.test(char) ? 13 : 8;
          }
          return Math.min(240, Math.max(112, 58 + text));
        })();
  return {
    left: node.position.x - width / 2,
    right: node.position.x + width / 2,
    top: node.position.y,
    bottom: node.position.y + 32,
  };
}

function expectStraightCorridorsClear(nodes: FlowNode[], edges: FlowEdge[]): void {
  const boxes = new Map(nodes.map((item) => [item.id, boxOf(item)]));
  for (const edge of edges) {
    if (edge.data?.back) continue;
    const source = boxes.get(edge.source)!;
    const target = boxes.get(edge.target)!;
    const sourceX = (source.left + source.right) / 2;
    const targetX = (target.left + target.right) / 2;
    if (Math.abs(sourceX - targetX) >= 1) continue;
    const labelY = (source.bottom + target.top) / 2;
    const clearance = forwardGap(edge.data?.label);
    for (const [id, box] of boxes) {
      if (id === edge.source || id === edge.target) continue;
      if (box.bottom <= source.bottom || box.top >= target.top) continue;
      const away = box.right <= sourceX - clearance || box.left >= sourceX + clearance;
      expect(away, `${id} blocks ${edge.id} at y=${labelY}`).toBe(true);
    }
  }
}

describe("layoutWorkflow forward corridors", () => {
  it("moves the source-analysis branch outside the review-to-design edge and label", () => {
    const layout = layoutWorkflow(orchestrate());
    const nodes = new Map(layout.nodes.map((item) => [item.id, item]));
    const review = nodes.get("review")!;
    const analyze = nodes.get("analyze")!;
    const analyzeBox = boxOf(analyze);

    expect(analyze.position.x).toBeLessThan(review.position.x);
    expect(analyzeBox.right).toBeLessThanOrEqual(review.position.x - forwardGap("direct"));
    expectStraightCorridorsClear(layout.nodes, layout.edges);
  });

  it("moves a centered side node to the free side and preserves row spacing", () => {
    const workflow: WorkflowDefinition = {
      id: "parallel",
      params: {},
      nodes: [
        node("start", "开始节点", { branch: { direct: "join", left: "left", right: "right" } }),
        node("left", "左侧较宽的中间节点", { next: "join" }),
        node("right", "右侧中间节点", { next: "join" }),
        node("join", "汇合节点", {}),
      ],
    };

    const layout = layoutWorkflow(workflow);
    const side = layout.nodes.filter((item) => item.id === "left" || item.id === "right");
    expect(side).toHaveLength(2);
    const [left, right] = side.map(boxOf).sort((a, b) => a.left - b.left);
    expect(right!.left - left!.right).toBeGreaterThanOrEqual(56);
    expectStraightCorridorsClear(layout.nodes, layout.edges);
  });
});

describe("layoutWorkflow back-edge sides", () => {
  it("routes a side node's back edge on the left instead of crossing the main trunk", () => {
    const workflow = orchestrate();
    const analyze = workflow.nodes.find((item) => item.id === "analyze")!;
    delete analyze.next;
    analyze.branch = { fit: "design", gaps: "intake" };

    const layout = layoutWorkflow(workflow);
    const edges = new Map(layout.edges.map((edge) => [edge.id, edge]));
    const sideGaps = edges.get("analyze->intake:gaps")!;
    const reviewGaps = edges.get("review->intake:gaps")!;
    const minLeft = Math.min(...layout.nodes.map((item) => boxOf(item).left));

    expect(sideGaps.data?.side).toBe("left");
    expect(sideGaps.sourceHandle).toBe("loop-out-left");
    expect(sideGaps.targetHandle).toBe("loop-in-left");
    expect(sideGaps.data?.laneX).toBeLessThan(minLeft);
    expect(reviewGaps.data?.side).toBe("right");
    expect(edges.get("debug->intake:requirements")!.data?.side).toBe("right");
  });
});
