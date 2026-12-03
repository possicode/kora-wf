import type { ReactElement, ReactNode } from "react";
import { cx } from "@src/utils/cx";

export type BadgeVariant = "default" | "brand" | "warning" | "danger";
type BadgeSize = "sm" | "md";

interface BadgeProps {
	/** 变体，默认 default */
	variant?: BadgeVariant;
	/** 尺寸，默认 md */
	size?: BadgeSize;
	/** 是否显示语义圆点（颜色随 variant） */
	dot?: boolean;
	children: ReactNode;
	className?: string;
}

/**
 * 变体 → 浅底（底色与文字同色相）。语义分工：正常/活跃态一律品牌紫 brand，
 * 非正常状态才用功能色——等待 warning 黄、失败 danger 红。
 * 功能色文字由填充色向主文字色混合派生：亮色 c07 近黑 → 压暗，暗色 c07 近白 → 提亮，
 * 一条表达式两主题各自得到可读的同色相文字。
 */
const variantCls: Record<BadgeVariant, string> = {
	default: "bg-c12 text-c08",
	brand: "bg-c03 text-c01",
	warning: "bg-c10/15 text-[color:color-mix(in_oklab,var(--c10)_60%,var(--c07))]",
	danger: "bg-c11/15 text-[color:color-mix(in_oklab,var(--c11)_60%,var(--c07))]",
};

/** 变体 → 圆点颜色 */
const dotColorCls: Record<BadgeVariant, string> = {
	default: "bg-c08",
	brand: "bg-c01",
	warning: "bg-c10",
	danger: "bg-c11",
};

/** 尺寸 → 容器样式；文本行高按字号给定，不能沿用 leading-none（会把文字上下缘裁掉） */
const sizeCls: Record<BadgeSize, string> = {
	sm: "h-5 gap-1 px-2 text-[11px] leading-4",
	md: "h-6 gap-1.5 px-2.5 text-xs leading-[18px]",
};

/** 尺寸 → 圆点尺寸 */
const dotSizeCls: Record<BadgeSize, string> = {
	sm: "size-1.5",
	md: "size-[7px]",
};

/** 状态徽章 / 标签：语义变体 + 可选圆点。 */
export function Badge(props: BadgeProps): ReactElement {
	const { variant = "default", size = "md", dot = false, children, className } = props;

	return (
		<span
			className={cx(
				"inline-flex max-w-full items-center rounded-sm font-medium whitespace-nowrap select-none",
				variantCls[variant],
				sizeCls[size],
				className,
			)}
		>
			{dot && <span className={cx("shrink-0 rounded-full", dotColorCls[variant], dotSizeCls[size])} />}
			<span className="truncate">{children}</span>
		</span>
	);
}
