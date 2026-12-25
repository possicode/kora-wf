import { Handle, type NodeProps, Position } from "@xyflow/react";
import type { CSSProperties, ReactElement } from "react";
import type { NodeStatus } from "@possicode/kora-wf-board-contract";
import { NODE_STATUS } from "@src/configs";
import { KoraFlowIcon, KoraRefreshIcon } from "@src/icons";
import { cx } from "@src/utils";
import type { StepFlowNode } from "./flow-layout";

/** 把手透明且不可交互，只负责给边定锚点。 */
const HANDLE = "pointer-events-none !size-1.5 !border-0 !bg-transparent";

/**
 * 连线锚点常驻在选中环外缘距卡片边框 4px 处（outline 2px + offset 2px）。
 * 句柄盒 6px（!size-1.5）且节点有 1px 边框，xyflow 又以外沿作连线锚点，
 * 故外扩 2px 即让锚点落在环外缘：1px 边框 - 3px 半高 + 2px = -4px。
 * 所有节点都预留这段间距、不随选中切换，箭头不会跳动；选中时正好贴住环。
 */
const HANDLE_INSET = 2;

/** 覆盖 xyflow 的句柄定位 transform，把锚点统一推到预留间距的外侧。 */
function handleStyle(position: Position): CSSProperties {
	switch (position) {
		case Position.Top:
			return { transform: `translate(-50%, calc(-50% - ${HANDLE_INSET}px))` };
		case Position.Bottom:
			return { transform: `translate(-50%, calc(50% + ${HANDLE_INSET}px))` };
		case Position.Left:
			return { transform: `translate(calc(-50% - ${HANDLE_INSET}px), -50%)` };
		case Position.Right:
			return { transform: `translate(calc(50% + ${HANDLE_INSET}px), -50%)` };
	}
}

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

/** 状态标记：只用一个字形 / 小圆圈，不抢节点文字；固定 12px 宽，状态切换时卡片宽度不抖动。 */
function StatusMark({ status }: { status: NodeStatus }): ReactElement {
	let mark: ReactElement;
	if (status === "completed") {
		mark = <span className="text-[11px] leading-none text-c01">✓</span>;
	} else if (status === "running") {
		mark = <span className="size-3 animate-spin rounded-full border-[1.5px] border-c01 border-t-transparent" />;
	} else if (status === "waiting") {
		mark = <span className="text-[11px] leading-none text-c10">?</span>;
	} else if (status === "failed") {
		mark = <span className="text-[11px] leading-none text-c11">✕</span>;
	} else {
		mark = <span className="size-2.5 rounded-full border border-c06" />;
	}
	return <span className="flex size-3 shrink-0 items-center justify-center">{mark}</span>;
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
				// 宽度随内容自适应：没有产出的进度/状态时自然收窄，过长才在 240px 截断
				"relative flex h-full w-max max-w-[240px] cursor-pointer items-center gap-1.5 rounded-md border px-2 text-xs transition-colors duration-200",
				// 选中圈常驻、只调透明度：outline-color 缺省取 currentColor（近黑），
				// 若选中时才加 outline，会先从黑闪一下再过渡到紫
				"outline-2 outline-offset-2",
				NODE_CARD[status],
				data.selected ? "outline-c01/70" : "outline-c01/0",
			)}
			title={`${label}${data.definition ? "" : ` · ${style.label}`}${label === data.node.id ? "" : `\n${data.node.id}`}`}
		>
			<Handle type="target" position={Position.Top} id="in" className={HANDLE} style={handleStyle(Position.Top)} />
			<Handle type="source" position={Position.Bottom} id="out" className={HANDLE} style={handleStyle(Position.Bottom)} />
			<Handle
				type="target"
				position={Position.Right}
				id="loop-in"
				className={HANDLE}
				style={handleStyle(Position.Right)}
			/>
			<Handle
				type="source"
				position={Position.Right}
				id="loop-out"
				className={HANDLE}
				style={handleStyle(Position.Right)}
			/>
			{/* 回边改走左侧侧槽时的锚点（见 chooseLoopSides） */}
			<Handle
				type="target"
				position={Position.Left}
				id="loop-in-left"
				className={HANDLE}
				style={handleStyle(Position.Left)}
			/>
			<Handle
				type="source"
				position={Position.Left}
				id="loop-out-left"
				className={HANDLE}
				style={handleStyle(Position.Left)}
			/>

			<KoraFlowIcon className="size-3 shrink-0 opacity-50" />
			<span className="min-w-0 flex-1 truncate text-left font-medium leading-none">{label}</span>
			{!data.definition && total > 0 && (
				<span className="shrink-0 text-[10px] leading-none tabular-nums opacity-60">
					{done}/{total}
				</span>
			)}
			{!data.definition && <StatusMark status={status} />}

			{visits > 1 && (
				<span className="absolute -top-2 -right-2 inline-flex items-center gap-0.5 rounded-full border border-c06 bg-c13 px-1 py-px text-[10px] leading-none text-c08 shadow-sm">
					<KoraRefreshIcon className="size-2.5" />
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
