import type { NodeStatus, RunStatus } from "@possicode/kora-wf-board-contract";
import type { BadgeVariant } from "@src/components/ui/badge";

export interface StatusMeta {
	label: string;
	/**
	 * 语义色：Badge 变体与流程图节点卡片共用同一套语义。
	 * 正常状态走品牌色：活跃=brand、终态成功=default（沉淀为中性）；
	 * 非正常状态走功能色：等待=warning（黄）、失败=danger（红）。
	 */
	variant: BadgeVariant;
}

export const NODE_STATUS: Record<NodeStatus, StatusMeta> = {
	idle: { label: "未执行", variant: "default" },
	running: { label: "执行中", variant: "brand" },
	waiting: { label: "等待回答", variant: "warning" },
	completed: { label: "已完成", variant: "default" },
	failed: { label: "已失败", variant: "danger" },
};

export const RUN_STATUS: Record<RunStatus, StatusMeta> = {
	active: { label: "进行中", variant: "brand" },
	succeeded: { label: "已成功", variant: "default" },
	failed: { label: "已失败", variant: "danger" },
};
