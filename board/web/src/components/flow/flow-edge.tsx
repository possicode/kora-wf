import type { EdgeProps } from "@xyflow/react";
import { BaseEdge, EdgeLabelRenderer, Position, getSmoothStepPath } from "@xyflow/react";
import type { ReactElement } from "react";
import { useTheme } from "@src/hooks";
import { type FlowEdge, LABEL_OFFSET } from "./flow-layout";
import { FLOW_PALETTE } from "./flow-palette";

/** 回边侧槽：短横伸出节点右侧，再竖直绕回上游节点。 */
const LOOP_GUTTER = 24;

/** 跳线半圆半径：略大于线宽，缩放后仍能看出是个跨线的小弯。 */
const HOP_RADIUS = 4;
/** 让位断口的长度：比半圆再高 1px，拱顶不会碰到被断开的线。 */
const NOTCH_HEIGHT = HOP_RADIUS + 1;

type Mark = { x: number; y: number; hop: boolean };
type Drawn = { path: string; arcs: string[] };

const near = (left: number, right: number): boolean => Math.abs(left - right) < 0.5;

/**
 * 横向段：交叉点处画一个向上鼓的小半圆（hop），或向右让出一小段断口（notch）。
 * 半圆两端要落在线段内部，贴着端点或太短的分段直接跳过。
 */
function horizontalSegment(y: number, fromX: number, toX: number, marks: Mark[] | undefined): Drawn {
	const forward = toX >= fromX;
	const low = Math.min(fromX, toX);
	const high = Math.max(fromX, toX);
	const ordered = (marks ?? [])
		.filter((mark) => near(mark.y, y) && mark.x > low && mark.x + NOTCH_HEIGHT < high)
		.sort((a, b) => (forward ? a.x - b.x : b.x - a.x));
	let path = "";
	const arcs: string[] = [];
	for (const mark of ordered) {
		if (mark.hop) {
			const enter = forward ? mark.x - HOP_RADIUS : mark.x + HOP_RADIUS;
			const exit = forward ? mark.x + HOP_RADIUS : mark.x - HOP_RADIUS;
			path += ` L ${enter},${y} A ${HOP_RADIUS} ${HOP_RADIUS} 0 0 ${forward ? 1 : 0} ${exit},${y}`;
			arcs.push(arcUp(mark.x, y));
		} else {
			const enter = forward ? mark.x : mark.x + NOTCH_HEIGHT;
			const exit = forward ? mark.x + NOTCH_HEIGHT : mark.x;
			path += ` L ${enter},${y} M ${exit},${y}`;
		}
	}
	return { path: `${path} L ${toX},${y}`, arcs };
}

/**
 * 竖向段：交叉点处向右拱起（hop），或向上让出一小段断口（notch）；
 * 断口只留在拱起的一侧，另一侧保持连续，否则交叉点旁边会空出一截。
 */
function verticalSegment(x: number, fromY: number, toY: number, marks: Mark[] | undefined): Drawn {
	const down = toY >= fromY;
	const low = Math.min(fromY, toY);
	const high = Math.max(fromY, toY);
	const ordered = (marks ?? [])
		.filter((mark) => near(mark.x, x) && mark.y - NOTCH_HEIGHT > low && mark.y < high)
		.sort((a, b) => (down ? a.y - b.y : b.y - a.y));
	let path = "";
	const arcs: string[] = [];
	for (const mark of ordered) {
		const { y } = mark;
		if (mark.hop) {
			const enter = down ? y - HOP_RADIUS : y + HOP_RADIUS;
			const exit = down ? y + HOP_RADIUS : y - HOP_RADIUS;
			path += ` L ${x},${enter} A ${HOP_RADIUS} ${HOP_RADIUS} 0 0 ${down ? 1 : 0} ${x},${exit}`;
			arcs.push(arcRight(x, y));
		} else {
			path += down ? ` L ${x},${y - NOTCH_HEIGHT} M ${x},${y}` : ` L ${x},${y} M ${x},${y - NOTCH_HEIGHT}`;
		}
	}
	return { path: `${path} L ${x},${toY}`, arcs };
}

/** 水平跳线的实线拱：虚线段落在半圆上会断成两截，单独补画一遍。 */
const arcUp = (x: number, y: number): string =>
	`M ${x - HOP_RADIUS},${y} A ${HOP_RADIUS} ${HOP_RADIUS} 0 0 1 ${x + HOP_RADIUS},${y}`;

/** 竖直跳线的实线拱：向上转 90°，从交叉点上方拱到下方、向右凸出。 */
const arcRight = (x: number, y: number): string =>
	`M ${x},${y - HOP_RADIUS} A ${HOP_RADIUS} ${HOP_RADIUS} 0 0 1 ${x},${y + HOP_RADIUS}`;

/** 前向边：直连走竖线，错位时下—横—下；横段和竖段都按交叉标记画跳线或断口。 */
function forwardPath(
	sx: number,
	sy: number,
	tx: number,
	ty: number,
	data: FlowEdge["data"],
): Drawn {
	const midY = (sy + ty) / 2;
	if (Math.abs(sx - tx) < 1) {
		const vertical = verticalSegment(sx, sy, ty, data?.vMarks);
		return { path: `M ${sx},${sy}${vertical.path}`, arcs: vertical.arcs };
	}
	const head = verticalSegment(sx, sy, midY, data?.vMarks);
	const across = horizontalSegment(midY, sx, tx, data?.hMarks);
	const tail = verticalSegment(tx, midY, ty, data?.vMarks);
	return {
		path: `M ${sx},${sy}${head.path}${across.path}${tail.path}`,
		arcs: [...head.arcs, ...across.arcs, ...tail.arcs],
	};
}

/** 自环的出口、入口已由布局错开到节点右侧上下两端（见 assignPorts），这里统一画成直角回环。 */
function loopPath(
	sourceY: number,
	targetY: number,
	laneX: number,
	startX: number,
	endX: number,
	data: FlowEdge["data"],
): Drawn {
	const head = horizontalSegment(sourceY, startX, laneX, data?.hMarks);
	const middle = verticalSegment(laneX, sourceY, targetY, data?.vMarks);
	const tail = horizontalSegment(targetY, laneX, endX, data?.hMarks);
	return {
		path: `M ${startX},${sourceY}${head.path}${middle.path}${tail.path}`,
		arcs: [...head.arcs, ...middle.arcs, ...tail.arcs],
	};
}

/**
 * 直角折线：正向走上下，回边绕右侧；标签铺卡片底色避免压线。
 * 回边标签统一贴在本车道竖线右侧，纵向位置与车道间距由布局阶段算好（见 assignLanes）。
 */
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
	const leftLoop = back && data?.side === "left";

	let path: string;
	let labelX: number;
	let labelY: number;
	/** 跳线的小半圆：虚线经过半圆会被断成两截、看起来不对称，单独用实线补画一遍。 */
	let hopArcs: string[] = [];
	if (back) {
		const laneX =
			data?.laneX ??
			(leftLoop ? Math.min(sourceX, targetX) - LOOP_GUTTER : Math.max(sourceX, targetX) + LOOP_GUTTER);
		const drawn = loopPath(
			sourceY + (data?.sourceOffsetY ?? 0),
			targetY + (data?.targetOffsetY ?? 0),
			laneX,
			data?.trimStartX ?? sourceX,
			data?.trimEndX ?? targetX,
			data,
		);
		path = drawn.path;
		hopArcs = drawn.arcs;
		labelX = leftLoop ? laneX - LABEL_OFFSET : laneX + LABEL_OFFSET;
		labelY = data?.labelY ?? (sourceY + targetY) / 2;
	} else if (data?.hMarks || data?.vMarks) {
		const drawn = forwardPath(sourceX, sourceY, targetX, targetY, data);
		path = drawn.path;
		hopArcs = drawn.arcs;
		labelX = (sourceX + targetX) / 2;
		labelY = (sourceY + targetY) / 2;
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
			{hopArcs.map((arc, index) => (
				<path
					key={`hop-${index}`}
					d={arc}
					fill="none"
					stroke={palette.edge}
					strokeWidth={1.2}
					strokeLinecap="round"
				/>
			))}
			{data?.label && (
				<EdgeLabelRenderer>
					<span
						className="pointer-events-none absolute rounded-sm bg-c05 px-1 text-[10px] leading-none whitespace-nowrap text-c08"
						style={{
							transform: `${back ? (leftLoop ? "translate(-100%, -50%)" : "translate(0, -50%)") : "translate(-50%, -50%)"} translate(${labelX}px, ${labelY}px)`,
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
