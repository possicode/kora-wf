import { Handle, type NodeProps, Position } from "@xyflow/react";
import type { ReactElement } from "react";
import type { NodeStatus } from "@possicode/kora-wf-board-contract";
import { cx } from "../lib/cx.ts";
import { NODE_STATUS } from "../status.ts";
import { FlowGlyphIcon, RefreshIcon } from "../ui/icons.tsx";
import type { StepFlowNode } from "./flow-layout.ts";

/** 把手透明且不可交互，只负责给边定锚点。 */
const HANDLE = "pointer-events-none !size-1.5 !border-0 !bg-transparent";

/**
 * 状态 → 卡片样式：1px 细边 + 极淡底——
 * 未执行=中性白卡，活跃（执行中）=品牌紫虚线，完成=淡紫沉淀；
 * 非正常状态走功能色：等待=黄虚线，失败=红边淡红底。
 */
const NODE_CARD: Record<NodeStatus, string> = {
	idle: "border-c06 bg-c05 text-c07",
	running: "border-dashed border-c01/70 bg-c01/10 text-c07",
	waiting: "border-dashed border-c10/60 bg-c10/10 text-c07",
	completed: "border-c01/25 bg-c03/60 text-c07",
	failed: "border-c11/40 bg-c11/10 text-c07",
};

/** 状态标记：只用一个字形 / 小圆圈，不抢节点文字；失败卡上的字形随 currentColor 反色。 */
function StatusMark({ status }: { status: NodeStatus }): ReactElement {
	if (status === "completed") {
		return <span className="shrink-0 text-[11px] leading-none text-c01">✓</span>;
	}
	if (status === "running") {
		return (
			<span className="size-3 shrink-0 animate-spin rounded-full border-[1.5px] border-c01 border-t-transparent" />
		);
	}
	if (status === "waiting") {
		return <span className="shrink-0 text-[11px] leading-none text-c10">?</span>;
	}
	if (status === "failed") {
		return <span className="shrink-0 text-[11px] leading-none text-c11">✕</span>;
	}
	return <span className="size-2.5 shrink-0 rounded-full border border-c06" />;
}

export function StepNode({ data }: NodeProps<StepFlowNode>): ReactElement {
	const status = data.state?.status ?? "idle";
	const style = NODE_STATUS[status];
	const { done, total } = data.progress;
	const visits = data.state?.visits ?? 0;
	const label = data.node.name ?? data.node.id;

	return (
		<div
			className={cx(
				"relative flex h-full w-full cursor-pointer items-center gap-1.5 rounded-md border px-2 text-xs transition-colors duration-200",
				// 选中圈常驻、只调透明度：outline-color 缺省取 currentColor（近黑），
				// 若选中时才加 outline，会先从黑闪一下再过渡到紫
				"outline outline-2 outline-offset-2",
				NODE_CARD[status],
				data.selected ? "outline-c01/70" : "outline-c01/0",
			)}
			title={`${label} · ${style.label}${label === data.node.id ? "" : `\n${data.node.id}`}`}
		>
			<Handle type="target" position={Position.Top} id="in" className={HANDLE} />
			<Handle type="source" position={Position.Bottom} id="out" className={HANDLE} />
			<Handle type="target" position={Position.Right} id="loop-in" className={HANDLE} />
			<Handle type="source" position={Position.Right} id="loop-out" className={HANDLE} />

			<FlowGlyphIcon className="size-3 shrink-0 opacity-50" />
			<span className="min-w-0 flex-1 truncate text-left font-medium leading-none">{label}</span>
			{total > 0 && (
				<span className="shrink-0 text-[10px] leading-none tabular-nums opacity-60">
					{done}/{total}
				</span>
			)}
			<StatusMark status={status} />

			{visits > 1 && (
				<span className="absolute -top-2 -right-2 inline-flex items-center gap-0.5 rounded-full border border-c06 bg-c13 px-1 py-px text-[10px] leading-none text-c08 shadow-sm">
					<RefreshIcon className="size-2.5" />
					{visits}
				</span>
			)}
		</div>
	);
}

export function EndNode(): ReactElement {
	return (
		<div className="flex h-full w-full items-center justify-center rounded-full border border-c06 bg-c05 text-[10px] text-c08">
			<Handle type="target" position={Position.Top} id="in" className={HANDLE} />
			结束
		</div>
	);
}

export const nodeTypes = { step: StepNode, end: EndNode };
