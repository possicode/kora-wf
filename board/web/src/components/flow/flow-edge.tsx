import type { EdgeProps } from "@xyflow/react";
import { BaseEdge, EdgeLabelRenderer, Position, getSmoothStepPath } from "@xyflow/react";
import type { ReactElement } from "react";
import { useTheme } from "@src/hooks";
import type { FlowEdge } from "./flow-layout";
import { FLOW_PALETTE } from "./flow-palette";

/** 回边侧槽：短横伸出节点右侧，再竖直绕回上游节点。 */
const LOOP_GUTTER = 24;

function loopPath(
	sourceX: number,
	sourceY: number,
	targetX: number,
	targetY: number,
	laneX: number,
): { path: string; labelX: number; labelY: number } {
	if (Math.abs(sourceX - targetX) < 1 && Math.abs(sourceY - targetY) < 1) {
		const top = sourceY - 16;
		return {
			path: `M ${sourceX},${sourceY} L ${laneX},${sourceY} L ${laneX},${top} L ${sourceX},${top}`,
			labelX: laneX - 6,
			labelY: top - 8,
		};
	}
	return {
		path: `M ${sourceX},${sourceY} L ${laneX},${sourceY} L ${laneX},${targetY} L ${targetX},${targetY}`,
		// 标签贴在入边横线上方、紧靠本车道左侧，避免被相邻车道的竖线穿过
		labelX: laneX - 6,
		labelY: targetY - 10,
	};
}

/** 直角折线：正向走上下，回边绕右侧；标签铺卡片底色避免压线。 */
export function FlowEdgeView({
	id,
	sourceX,
	sourceY,
	targetX,
	targetY,
	sourcePosition,
	targetPosition,
	data,
	markerEnd,
}: EdgeProps<FlowEdge>): ReactElement {
	const [theme] = useTheme();
	const palette = FLOW_PALETTE[theme];
	const back = Boolean(data?.back);
	const active = Boolean(data?.active);

	let path: string;
	let labelX: number;
	let labelY: number;
	if (back) {
		const laneX = data?.laneX ?? Math.max(sourceX, targetX) + LOOP_GUTTER;
		({ path, labelX, labelY } = loopPath(sourceX, sourceY, targetX, targetY, laneX));
	} else {
		[path, labelX, labelY] = getSmoothStepPath({
			sourceX,
			sourceY,
			targetX,
			targetY,
			sourcePosition: sourcePosition ?? Position.Bottom,
			targetPosition: targetPosition ?? Position.Top,
			borderRadius: 0,
			offset: 24,
		});
	}

	return (
		<>
			<BaseEdge
				id={id}
				path={path}
				markerEnd={markerEnd}
				style={{
					stroke: active ? palette.active : palette.edge,
					strokeWidth: active ? 1.6 : 1.2,
					strokeDasharray: back ? "4 3" : undefined,
					strokeLinecap: "round",
					strokeLinejoin: "round",
				}}
			/>
			{data?.label && (
				<EdgeLabelRenderer>
					<span
						className="pointer-events-none absolute rounded-sm bg-c05 px-1 text-[10px] leading-none text-c08"
						style={{
							transform: `${back ? "translate(-100%, -50%)" : "translate(-50%, -50%)"} translate(${labelX}px, ${labelY}px)`,
						}}
					>
						{data.label}
					</span>
				</EdgeLabelRenderer>
			)}
		</>
	);
}

export const edgeTypes = { flow: FlowEdgeView };
