import { type ReactNode } from "react";

/** 居中的加载 / 空态 / 错误提示；外层布局差异由 className 决定。 */
export function EmptyState({
  className = "",
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={`flex flex-col items-center justify-center gap-3 p-8 text-center text-sm text-slate-500 ${className}`}
    >
      {children}
    </div>
  );
}
