import { Handle, type NodeProps, Position } from "@xyflow/react";
import type { NodeStatus } from "@possicode/kora-wf-board-contract";
import { NODE_STATUS } from "../status.ts";
import type { StepFlowNode } from "./flow-layout.ts";

/** 把手透明且不可交互，只负责给边定锚点。 */
const HANDLE = "pointer-events-none !size-1.5 !border-0 !bg-transparent";

function FlowGlyph() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      className="size-3 shrink-0 text-slate-400"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.2"
      strokeLinecap="round"
    >
      <circle cx="4" cy="4" r="1.7" />
      <circle cx="12" cy="8" r="1.7" />
      <circle cx="4" cy="12" r="1.7" />
      <path d="M5.7 4.6 10.3 7.2M5.7 11.4 10.3 8.8" />
    </svg>
  );
}

/** 状态标记：只用一个字形 / 小圆圈，不抢节点文字。 */
function StatusMark({ status }: { status: NodeStatus }) {
  if (status === "completed") {
    return <span className="shrink-0 text-[11px] leading-none text-emerald-600">✓</span>;
  }
  if (status === "running") {
    return (
      <span className="size-3 shrink-0 animate-spin rounded-full border-[1.5px] border-blue-500 border-t-transparent" />
    );
  }
  if (status === "waiting") {
    return <span className="shrink-0 text-[11px] leading-none text-amber-600">?</span>;
  }
  if (status === "failed") {
    return <span className="shrink-0 text-[11px] leading-none text-red-500">✕</span>;
  }
  return <span className="size-2.5 shrink-0 rounded-full border border-slate-300" />;
}

export function StepNode({ data }: NodeProps<StepFlowNode>) {
  const status = data.state?.status ?? "idle";
  const style = NODE_STATUS[status];
  const { done, total } = data.progress;
  const visits = data.state?.visits ?? 0;
  const label = data.node.name ?? data.node.id;

  return (
    <div
      className={`relative flex h-full w-full cursor-pointer items-center gap-1.5 rounded-md border px-2 text-xs ${style.card} ${
        data.selected ? "outline outline-2 outline-offset-2 outline-blue-400/70" : ""
      }`}
      title={`${label} · ${style.label}${label === data.node.id ? "" : `\n${data.node.id}`}`}
    >
      <Handle type="target" position={Position.Top} id="in" className={HANDLE} />
      <Handle type="source" position={Position.Bottom} id="out" className={HANDLE} />
      <Handle type="target" position={Position.Right} id="loop-in" className={HANDLE} />
      <Handle type="source" position={Position.Right} id="loop-out" className={HANDLE} />

      <FlowGlyph />
      <span className="min-w-0 flex-1 truncate text-left font-medium leading-none">{label}</span>
      {total > 0 && (
        <span className="shrink-0 tabular-nums text-[10px] leading-none text-slate-400">
          {done}/{total}
        </span>
      )}
      <StatusMark status={status} />

      {visits > 1 && (
        <span className="absolute -right-2 -top-2 inline-flex items-center gap-0.5 rounded-full border border-slate-200 bg-white px-1 py-px text-[10px] leading-none text-slate-500 shadow-sm">
          <span aria-hidden="true">↻</span>
          {visits}
        </span>
      )}
    </div>
  );
}

export function EndNode() {
  return (
    <div className="flex h-full w-full items-center justify-center rounded-full border border-slate-300 bg-white text-[10px] text-slate-400">
      <Handle type="target" position={Position.Top} id="in" className={HANDLE} />
      结束
    </div>
  );
}

export const nodeTypes = { step: StepNode, end: EndNode };
