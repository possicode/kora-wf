import { Handle, type NodeProps, Position } from "@xyflow/react";
import { NODE_STATUS } from "../status.ts";
import type { StepFlowNode } from "./flow-layout.ts";

const HIDDEN_HANDLE = { opacity: 0 } as const;

export function StepNode({ data }: NodeProps<StepFlowNode>) {
  const status = data.state?.status ?? "idle";
  const style = NODE_STATUS[status];
  const visits = data.state?.visits ?? 0;
  return (
    <div
      className={`relative flex h-16 w-[200px] cursor-pointer flex-col justify-center rounded-lg border-2 px-3 shadow-sm ${style.card} ${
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

export function EndNode() {
  return (
    <div className="flex h-12 w-12 items-center justify-center rounded-full border-2 border-slate-400 bg-white text-xs text-slate-500">
      <Handle type="target" position={Position.Left} id="in" style={HIDDEN_HANDLE} />
      结束
    </div>
  );
}

export const nodeTypes = { step: StepNode, end: EndNode };
