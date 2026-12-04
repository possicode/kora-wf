import type { ReactElement, ReactNode } from "react";
import { cx } from "@src/utils/cx";

type CalloutTone = "warning" | "danger";

/**
 * 色调 → 边框、浅底与同色相文字。
 * 功能色文字向主文字色混合：亮色压暗、暗色提亮，双主题各自可读。
 */
const toneCls: Record<CalloutTone, string> = {
	warning: "border-c10/40 bg-c10/10 text-[color:color-mix(in_oklab,var(--c10)_65%,var(--c07))]",
	danger: "border-c11/40 bg-c11/10 text-[color:color-mix(in_oklab,var(--c11)_65%,var(--c07))]",
};

interface CalloutProps {
	tone: CalloutTone;
	className?: string;
	children: ReactNode;
}

/** 提示块：等待回答、失败原因、重跑风险等非正常状态信息。 */
export function Callout({ tone, className, children }: CalloutProps): ReactElement {
	return <div className={cx("rounded-lg border", toneCls[tone], className)}>{children}</div>;
}
