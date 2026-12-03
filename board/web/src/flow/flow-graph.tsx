import "@xyflow/react/dist/style.css";
import { Background, Controls, ReactFlow } from "@xyflow/react";
import { useMemo } from "react";
import type { NodeState, WorkflowDefinition } from "@possicode/kora-wf-board-contract";
import { type FlowNode, layoutWorkflow } from "./flow-layout.ts";
import { nodeTypes } from "./flow-nodes.tsx";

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
