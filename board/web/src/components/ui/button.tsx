import type { ReactElement, ReactNode } from "react";
import { cx } from "@src/utils/cx";

type ButtonVariant = "primary" | "secondary" | "ghost";
type ButtonSize = "sm" | "md";

interface ButtonProps {
	/** 按钮类型，默认 button */
	type?: "button" | "submit";
	/** 变体，默认 primary */
	variant?: ButtonVariant;
	/** 尺寸，默认 md */
	size?: ButtonSize;
	/** 是否禁用 */
	disabled?: boolean;
	/** 悬停提示 */
	title?: string;
	/** 内容前缀：图标等，置于文案左侧 */
	prefix?: ReactNode;
	onClick?: () => void;
	children: ReactNode;
	/** 自定义类名 */
	className?: string;
}

/** 变体 → 样式（强度从实心到透明递减；主色只用于主按钮与次按钮的浅底，其余保持中性） */
const variantCls: Record<ButtonVariant, string> = {
	// 实心主按钮：品牌主色平铺 + 白字，悬停/按下提亮到 c02
	primary: "bg-c01 text-white hover:bg-c02 active:bg-c02",
	// 浅底次按钮：主色浅底 c03 + 主色文字，与实心主按钮同色相
	secondary: "bg-c03 text-c01 hover:bg-c01/25 active:bg-c01/25",
	// 幽灵按钮：透明底 + 悬停次级表面填充（半透明 c12，在卡片/顶栏上同样可见）
	ghost: "bg-transparent text-c07 hover:bg-c12 active:bg-c15",
};

/** 尺寸 → 样式 */
const sizeCls: Record<ButtonSize, string> = {
	sm: "h-8 gap-1.5 px-3.5 text-[13px]",
	md: "h-10 gap-2 px-5 text-sm",
};

/** 尺寸 → 圆角：随尺寸递增，避免小按钮过度圆润 */
const radiusCls: Record<ButtonSize, string> = {
	sm: "rounded-md",
	md: "rounded-lg",
};

/** 按钮外观类名；路由跳转用 `<Link>` 承载时复用，保持与按钮一致。 */
export function buttonCls(variant: ButtonVariant = "primary", size: ButtonSize = "md"): string {
	return cx(
		"inline-flex items-center justify-center whitespace-nowrap select-none",
		variant === "primary" ? "font-semibold" : "font-medium",
		"transition-colors duration-200",
		// 按压反馈：1px 下移，模拟物理按压（transform 非动画，reduced-motion 友好）
		"active:translate-y-px",
		// 聚焦描边：中性半透明环，双主题通用
		"focus-visible:ring-2 focus-visible:ring-c07/40 focus-visible:outline-none",
		"disabled:pointer-events-none disabled:opacity-50",
		variantCls[variant],
		sizeCls[size],
		radiusCls[size],
	);
}

/** 按钮：双主题通用的基础交互件，聚焦描边与按压反馈与参考项目对齐。 */
export function Button(props: ButtonProps): ReactElement {
	const {
		type = "button",
		variant = "primary",
		size = "md",
		disabled = false,
		title,
		prefix,
		onClick,
		children,
		className,
	} = props;

	return (
		<button
			type={type}
			disabled={disabled}
			title={title}
			onClick={onClick}
			className={cx(buttonCls(variant, size), className)}
		>
			{prefix && <span className="flex shrink-0 items-center">{prefix}</span>}
			{children}
		</button>
	);
}
