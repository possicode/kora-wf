import "@xyflow/react/dist/style.css";
import { Background, BackgroundVariant, MarkerType, ReactFlow } from "@xyflow/react";
import { useMemo } from "react";
import type { NodeState, WorkflowDefinition } from "@possicode/kora-wf-board-contract";
import { type FlowNode, layoutWorkflow, nodeProgress } from "./flow-layout.ts";
import { edgeTypes } from "./flow-edge.tsx";
import { nodeTypes } from "./flow-nodes.tsx";

const EDGE_ARROW = "#94a3b8";
const EDGE_ARROW_ACTIVE = "#60a5fa";
const GRID = "#e2e8f0";

interface Props {
  workflow: WorkflowDefinition;
  states: Record<string, NodeState> | undefined;
  selected: string | null;
  onSelect: (nodeId: string | null) => void;
}

/** ReactFlow 容器：只负责把运行状态叠加到布局结果上。 */
export function FlowGraph({ workflow, states, selected, onSelect }: Props) {
  const layout = useMemo(() => layoutWorkflow(workflow), [workflow]);

  const nodes = useMemo<FlowNode[]>(
    () =>
      layout.nodes.map((node) => {
        if (node.type !== "step") return node;
        const state = states?.[node.id];
        return {
          ...node,
          data: {
            ...node.data,
            state,
            selected: node.id === selected,
            progress: nodeProgress(node.data.node, state),
          },
        };
      }),
    [layout, states, selected],
  );

  const edges = useMemo(
    () =>
      layout.edges.map((edge) => {
        const active = !edge.data?.back && states?.[edge.target]?.status === "running";
        return {
          ...edge,
          markerEnd: {
            type: MarkerType.ArrowClosed,
            width: 14,
            height: 14,
            color: active ? EDGE_ARROW_ACTIVE : EDGE_ARROW,
          },
          data: { ...edge.data, active },
        };
      }),
    [layout, states],
  );

  return (
    <ReactFlow
      key={workflow.id}
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      fitView
      fitViewOptions={{ padding: "40px", maxZoom: 1 }}
      minZoom={0.35}
      maxZoom={1.5}
      nodesDraggable={false}
      nodesConnectable={false}
      elementsSelectable={false}
      onNodeClick={(_, node) => onSelect(node.type === "step" ? node.id : null)}
      onPaneClick={() => onSelect(null)}
    >
      <Background variant={BackgroundVariant.Dots} gap={16} size={1} color={GRID} />
    </ReactFlow>
  );
}
