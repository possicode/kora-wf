import type { ReactElement, ReactNode } from "react";
import { cx } from "@src/utils/cx";

interface IconButtonProps {
	/** 无障碍名称，缺省同时作为悬停提示 */
	label: string;
	/** 悬停提示，缺省沿用 label */
	title?: string;
	onClick?: () => void;
	disabled?: boolean;
	/** 激活态：图标转主色（如复制成功） */
	active?: boolean;
	children: ReactNode;
	className?: string;
}

/** 图标按钮：固定尺寸的纯图标交互件，用于关闭弹窗 / 面板、复制等无文字操作。 */
export function IconButton({
	label,
	title,
	onClick,
	disabled = false,
	active = false,
	children,
	className,
}: IconButtonProps): ReactElement {
	return (
		<button
			type="button"
			onClick={onClick}
			disabled={disabled}
			title={title ?? label}
			aria-label={label}
			className={cx(
				"inline-flex size-7 shrink-0 items-center justify-center rounded-md transition-colors duration-200",
				active ? "text-c01" : "text-c08 hover:bg-c12 hover:text-c07",
				"focus-visible:ring-2 focus-visible:ring-c07/40 focus-visible:outline-none",
				"disabled:pointer-events-none disabled:opacity-50",
				className,
			)}
		>
			{children}
		</button>
	);
}
