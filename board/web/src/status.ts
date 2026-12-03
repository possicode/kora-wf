import type { NodeStatus, RunStatus } from "@possicode/kora-wf-board-contract";

export interface StatusStyle {
  label: string;
  /** 流程图节点卡片：1px 细边 + 极淡底，和参考板一致。 */
  card: string;
  dot: string;
}

export const NODE_STATUS: Record<NodeStatus, StatusStyle> = {
  idle: {
    label: "未执行",
    card: "border-slate-300 bg-white text-slate-700",
    dot: "bg-slate-300",
  },
  running: {
    label: "执行中",
    card: "border-dashed border-blue-400/70 bg-blue-50/70 text-slate-900",
    dot: "bg-blue-500 animate-pulse",
  },
  waiting: {
    label: "等待回答",
    card: "border-dashed border-amber-400/80 bg-amber-50/70 text-slate-900",
    dot: "bg-amber-500",
  },
  completed: {
    label: "已完成",
    card: "border-emerald-400/70 bg-emerald-50/60 text-slate-800",
    dot: "bg-emerald-500",
  },
  failed: {
    label: "已失败",
    card: "border-red-400/70 bg-red-50/60 text-slate-800",
    dot: "bg-red-500",
  },
};

export const RUN_STATUS: Record<RunStatus, { label: string; badge: string }> = {
  active: { label: "进行中", badge: "bg-blue-100 text-blue-700" },
  succeeded: { label: "已成功", badge: "bg-emerald-100 text-emerald-700" },
  failed: { label: "已失败", badge: "bg-red-100 text-red-700" },
};
