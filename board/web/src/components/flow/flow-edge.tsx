import type { EdgeProps } from "@xyflow/react";
import { BaseEdge, EdgeLabelRenderer, Position, getSmoothStepPath } from "@xyflow/react";
import type { ReactElement } from "react";
import { useTheme } from "@src/hooks";
import { type FlowEdge, LABEL_OFFSET } from "./flow-layout";
import { FLOW_PALETTE } from "./flow-palette";

/** 回边侧槽：短横伸出节点右侧，再竖直绕回上游节点。 */
const LOOP_GUTTER = 24;

function loopPath(
	sourceY: number,
	targetY: number,
	laneX: number,
	startX: number,
	endX: number,
	selfLoop: boolean,
): string {
	// 自环：绕到节点上沿再折回
	const endY = selfLoop ? sourceY - 16 : targetY;
	return `M ${startX},${sourceY} L ${laneX},${sourceY} L ${laneX},${endY} L ${endX},${endY}`;
}

/**
 * 直角折线：正向走上下，回边绕右侧；标签铺卡片底色避免压线。
 * 回边标签统一贴在本车道竖线右侧，纵向位置与车道间距由布局阶段算好（见 assignLanes）。
 */
export function FlowEdgeView({
	id,
	source,
	target,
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

	let path: string;
	let labelX: number;
	let labelY: number;
	if (back) {
		const laneX = data?.laneX ?? Math.max(sourceX, targetX) + LOOP_GUTTER;
		path = loopPath(
			sourceY,
			targetY,
			laneX,
			data?.trimStartX ?? sourceX,
			data?.trimEndX ?? targetX,
			source === target,
		);
		labelX = laneX + LABEL_OFFSET;
		labelY = data?.labelY ?? (sourceY + targetY) / 2;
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
				// 收在内侧车道上的回边与内侧回边共用同一个箭头，不再单独画
				markerEnd={data?.trimEndX === undefined ? markerEnd : undefined}
				style={{
					stroke: palette.edge,
					strokeWidth: 1.2,
					strokeDasharray: back ? "4 3" : undefined,
					strokeLinecap: "round",
					strokeLinejoin: "round",
				}}
			/>
			{data?.label && (
				<EdgeLabelRenderer>
					<span
						className="pointer-events-none absolute rounded-sm bg-c05 px-1 text-[10px] leading-none whitespace-nowrap text-c08"
						style={{
							transform: `${back ? "translate(0, -50%)" : "translate(-50%, -50%)"} translate(${labelX}px, ${labelY}px)`,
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
