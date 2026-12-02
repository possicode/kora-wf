import "@xyflow/react/dist/style.css";
import dagre from "@dagrejs/dagre";
import {
  Background,
  Controls,
  type Edge,
  Handle,
  MarkerType,
  type Node,
  type NodeProps,
  Position,
  ReactFlow,
} from "@xyflow/react";
import { useMemo } from "react";
import type { NodeState, WorkflowDefinition, WorkflowNode } from "../api.ts";
import { NODE_STATUS } from "../status.tsx";

const END = "$end";
const END_ID = "__end__";
const NODE_WIDTH = 200;
const NODE_HEIGHT = 64;
const END_SIZE = 48;

type StepData = { node: WorkflowNode; state: NodeState | undefined; selected: boolean };
type StepFlowNode = Node<StepData, "step">;
type EndFlowNode = Node<Record<string, never>, "end">;

const HIDDEN_HANDLE = { opacity: 0 } as const;

function StepNode({ data }: NodeProps<StepFlowNode>) {
  const status = data.state?.status ?? "idle";
  const style = NODE_STATUS[status];
  const visits = data.state?.visits ?? 0;
  return (
    <div
      className={`relative flex h-16 w-[200px] cursor-pointer flex-col justify-center rounded-lg border-2 px-3 shadow-sm ${style.node} ${
        data.selected ? "ring-4 ring-blue-200" : ""
      }`}
      title={style.label}
    >
      <Handle type="target" position={Position.Left} id="in" style={HIDDEN_HANDLE} />
      <Handle type="source" position={Position.Right} id="out" style={HIDDEN_HANDLE} />
      <Handle
        type="target"
        position={Position.Bottom}
        id="loop-in"
        style={{ ...HIDDEN_HANDLE, left: "35%" }}
      />
      <Handle
        type="source"
        position={Position.Bottom}
        id="loop-out"
        style={{ ...HIDDEN_HANDLE, left: "65%" }}
      />
      <div className="flex items-center gap-2">
        <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${style.dot}`} />
        <span className="truncate text-sm font-medium text-slate-900">
          {data.node.name ?? data.node.id}
        </span>
        {status === "waiting" && <span className="text-amber-600">⚠</span>}
      </div>
      <div className="mt-0.5 truncate pl-4.5 font-mono text-xs text-slate-500">{data.node.id}</div>
      {visits > 1 && (
        <span className="absolute -top-2 -right-2 rounded-full bg-slate-700 px-1.5 text-xs text-white">
          ×{visits}
        </span>
      )}
    </div>
  );
}

function EndNode() {
  return (
    <div className="flex h-12 w-12 items-center justify-center rounded-full border-2 border-slate-400 bg-white text-xs text-slate-500">
      <Handle type="target" position={Position.Left} id="in" style={HIDDEN_HANDLE} />
      结束
    </div>
  );
}

const nodeTypes = { step: StepNode, end: EndNode };

interface Props {
  workflow: WorkflowDefinition;
  states: Record<string, NodeState> | undefined;
  selected: string | null;
  onSelect: (nodeId: string | null) => void;
}

export function FlowGraph({ workflow, states, selected, onSelect }: Props) {
  const layout = useMemo(() => layoutWorkflow(workflow), [workflow]);

  const nodes = useMemo<Array<StepFlowNode | EndFlowNode>>(
    () =>
      layout.nodes.map((node) =>
        node.type === "step"
          ? {
              ...node,
              data: {
                ...node.data,
                state: states?.[node.id],
                selected: node.id === selected,
              },
            }
          : node,
      ),
    [layout, states, selected],
  );

  return (
    <ReactFlow
      key={workflow.id}
      nodes={nodes}
      edges={layout.edges}
      nodeTypes={nodeTypes}
      fitView
      fitViewOptions={{ padding: "48px", maxZoom: 1.2 }}
      minZoom={0.2}
      nodesDraggable={false}
      nodesConnectable={false}
      elementsSelectable={false}
      onNodeClick={(_, node) => onSelect(node.type === "step" ? node.id : null)}
      onPaneClick={() => onSelect(null)}
    >
      <Background />
      <Controls showInteractive={false} />
    </ReactFlow>
  );
}

/**
 * 自动布局：只用前向边参与 dagre 排布，回边（指向定义顺序中不靠后的节点，如返工循环）
 * 从节点底部绕回并画成虚线，避免循环打乱主流程的顺序。
 */
function layoutWorkflow(workflow: WorkflowDefinition): {
  nodes: Array<StepFlowNode | EndFlowNode>;
  edges: Edge[];
} {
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

  const nodes: Array<StepFlowNode | EndFlowNode> = workflow.nodes.map((node) => ({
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
