import type { NodeStatus, RunStatus } from "./api.ts";

export const NODE_STATUS: Record<NodeStatus, { label: string; node: string; dot: string }> = {
  idle: { label: "未执行", node: "border-slate-300 bg-white", dot: "bg-slate-300" },
  running: { label: "执行中", node: "border-blue-500 bg-blue-50", dot: "bg-blue-500 animate-pulse" },
  waiting: { label: "等待回答", node: "border-amber-500 bg-amber-50", dot: "bg-amber-500" },
  completed: { label: "已完成", node: "border-emerald-500 bg-emerald-50", dot: "bg-emerald-500" },
  failed: { label: "已失败", node: "border-red-500 bg-red-50", dot: "bg-red-500" },
};

export const RUN_STATUS: Record<RunStatus, { label: string; badge: string }> = {
  active: { label: "进行中", badge: "bg-blue-100 text-blue-700" },
  succeeded: { label: "已成功", badge: "bg-emerald-100 text-emerald-700" },
  failed: { label: "已失败", badge: "bg-red-100 text-red-700" },
};

export function RunBadge({ status }: { status: RunStatus }) {
  const { label, badge } = RUN_STATUS[status];
  return <span className={`rounded px-1.5 py-0.5 text-xs ${badge}`}>{label}</span>;
}

export function formatTime(value: string | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("zh-CN", { hour12: false });
}
