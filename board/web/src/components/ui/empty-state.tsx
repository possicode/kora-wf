import type { ReactElement, ReactNode } from "react";
import { cx } from "@src/utils/cx";

/** 居中的加载 / 空态 / 错误提示；外层布局差异由 className 决定。 */
export function EmptyState({
	className,
	children,
}: {
	className?: string;
	children: ReactNode;
}): ReactElement {
	return (
		<div className={cx("flex flex-col items-center justify-center gap-3 p-8 text-center text-sm text-c08", className)}>
			{children}
		</div>
	);
}
