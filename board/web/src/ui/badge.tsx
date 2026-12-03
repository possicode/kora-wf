import { type ReactNode } from "react";

/** 通用徽标；颜色由调用方按业务状态传入。 */
export function Badge({ className, children }: { className: string; children: ReactNode }) {
  return <span className={`rounded px-1.5 py-0.5 text-xs ${className}`}>{children}</span>;
}

/** 小标签，用于产物的类型 / 必需性与分支名。 */
export function Tag({ children }: { children: ReactNode }) {
  return <span className="rounded bg-slate-100 px-1.5 text-xs text-slate-600">{children}</span>;
}
