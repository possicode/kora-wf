import "@xyflow/react/dist/style.css";
import { Background, BackgroundVariant, MarkerType, ReactFlow, type NodeOrigin } from "@xyflow/react";
import { useMemo, type ReactElement } from "react";
import type { NodeState, WorkflowDefinition } from "@possicode/kora-wf-board-contract";
import { useTheme } from "@src/hooks";
import { edgeTypes } from "./flow-edge";
import { type FlowNode, layoutWorkflow, nodeProgress } from "./flow-layout";
import { nodeTypes } from "./flow-nodes";
import { FLOW_PALETTE } from "./flow-palette";

interface Props {
	workflow: WorkflowDefinition;
	/** 各节点运行状态；不传即只看定义，不画状态标记与产物进度。 */
	states?: Record<string, NodeState>;
	selected: string | null;
	onSelect: (nodeId: string | null) => void;
}

/** 节点宽度由内容决定，position 指向顶部中点，不同宽度的卡片沿同一中轴对齐。 */
const NODE_ORIGIN: NodeOrigin = [0.5, 0];

/** ReactFlow 容器：只负责把运行状态叠加到布局结果上。 */
export function FlowGraph({ workflow, states, selected, onSelect }: Props): ReactElement {
	const definition = states === undefined;
	const [theme] = useTheme();
	const palette = FLOW_PALETTE[theme];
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
						definition,
					},
				};
			}),
		[layout, states, selected, definition],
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
						color: active ? palette.active : palette.arrow,
					},
					data: { ...edge.data, active },
				};
			}),
		[layout, states, palette],
	);

	return (
		<ReactFlow
			key={workflow.id}
			nodes={nodes}
			edges={edges}
			nodeTypes={nodeTypes}
			edgeTypes={edgeTypes}
			nodeOrigin={NODE_ORIGIN}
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
			<Background variant={BackgroundVariant.Dots} gap={16} size={1} color={palette.grid} />
		</ReactFlow>
	);
}
