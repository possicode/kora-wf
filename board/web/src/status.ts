import type { NodeStatus, RunStatus } from "@possicode/kora-wf-board-contract";

export interface StatusStyle {
  label: string;
  /** 流程图节点卡片的边框与底色。 */
  card: string;
  dot: string;
}

export const NODE_STATUS: Record<NodeStatus, StatusStyle> = {
  idle: { label: "未执行", card: "border-slate-300 bg-white", dot: "bg-slate-300" },
  running: { label: "执行中", card: "border-blue-500 bg-blue-50", dot: "bg-blue-500 animate-pulse" },
  waiting: { label: "等待回答", card: "border-amber-500 bg-amber-50", dot: "bg-amber-500" },
  completed: { label: "已完成", card: "border-emerald-500 bg-emerald-50", dot: "bg-emerald-500" },
  failed: { label: "已失败", card: "border-red-500 bg-red-50", dot: "bg-red-500" },
};

export const RUN_STATUS: Record<RunStatus, { label: string; badge: string }> = {
  active: { label: "进行中", badge: "bg-blue-100 text-blue-700" },
  succeeded: { label: "已成功", badge: "bg-emerald-100 text-emerald-700" },
  failed: { label: "已失败", badge: "bg-red-100 text-red-700" },
};
