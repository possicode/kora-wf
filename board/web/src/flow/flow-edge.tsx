import type { EdgeProps } from "@xyflow/react";
import { BaseEdge, EdgeLabelRenderer, Position, getSmoothStepPath } from "@xyflow/react";
import type { FlowEdge } from "./flow-layout.ts";

/** 回边侧槽：短横伸出节点右侧，再竖直绕回上游节点。 */
const LOOP_GUTTER = 24;
const STROKE = "#b6c2d1";
const STROKE_ACTIVE = "#60a5fa";

function loopPath(
  sourceX: number,
  sourceY: number,
  targetX: number,
  targetY: number,
): { path: string; labelX: number; labelY: number } {
  if (Math.abs(sourceX - targetX) < 1 && Math.abs(sourceY - targetY) < 1) {
    const outer = sourceX + LOOP_GUTTER;
    const top = sourceY - 16;
    return {
      path: `M ${sourceX},${sourceY} L ${outer},${sourceY} L ${outer},${top} L ${sourceX},${top}`,
      labelX: outer,
      labelY: (sourceY + top) / 2,
    };
  }
  const outer = Math.max(sourceX, targetX) + LOOP_GUTTER;
  return {
    path: `M ${sourceX},${sourceY} L ${outer},${sourceY} L ${outer},${targetY} L ${targetX},${targetY}`,
    labelX: outer,
    labelY: (sourceY + targetY) / 2,
  };
}

/** 直角折线：正向走上下，回边绕右侧；标签铺白底避免压线。 */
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
}: EdgeProps<FlowEdge>) {
  const back = Boolean(data?.back);
  const active = Boolean(data?.active);

  let path: string;
  let labelX: number;
  let labelY: number;
  if (back) {
    ({ path, labelX, labelY } = loopPath(sourceX, sourceY, targetX, targetY));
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
          stroke: active ? STROKE_ACTIVE : STROKE,
          strokeWidth: active ? 1.6 : 1.2,
          strokeDasharray: back ? "4 3" : undefined,
          strokeLinecap: "round",
          strokeLinejoin: "round",
        }}
      />
      {data?.label && (
        <EdgeLabelRenderer>
          <span
            className="nodrag nopan pointer-events-none absolute rounded-sm bg-white px-1 text-[10px] leading-none text-slate-400"
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
          >
            {data.label}
          </span>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

export const edgeTypes = { flow: FlowEdgeView };
