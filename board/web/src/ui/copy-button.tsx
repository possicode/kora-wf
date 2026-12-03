import { useState, type ReactElement } from "react";
import { cx } from "../lib/cx.ts";
import { Button } from "./button.tsx";
import { CheckIcon, CopyIcon } from "./icons.tsx";

interface CopyButtonProps {
	text: string;
	/** 传入则按次按钮形态展示「图标 + 文字」，缺省为纯图标按钮 */
	label?: string;
	disabled?: boolean;
	className?: string;
}

/** 复制按钮；剪贴板不可用（非安全上下文等）时回退到 execCommand。 */
export function CopyButton({ text, label, disabled = false, className }: CopyButtonProps): ReactElement {
	const [copied, setCopied] = useState(false);

	const copy = async () => {
		try {
			await navigator.clipboard.writeText(text);
		} catch {
			const area = document.createElement("textarea");
			area.value = text;
			document.body.append(area);
			area.select();
			document.execCommand("copy");
			area.remove();
		}
		setCopied(true);
		window.setTimeout(() => setCopied(false), 1500);
	};

	if (label !== undefined) {
		return (
			<Button
				variant="secondary"
				size="sm"
				disabled={disabled}
				onClick={() => void copy()}
				prefix={
					copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />
				}
				className={className}
			>
				{copied ? "已复制" : label}
			</Button>
		);
	}

	return (
		<button
			type="button"
			disabled={disabled}
			onClick={() => void copy()}
			title={copied ? "已复制" : "复制"}
			aria-label={copied ? "已复制" : "复制"}
			className={cx(
				"inline-flex size-7 shrink-0 items-center justify-center rounded-md transition-colors duration-200",
				copied ? "text-c01" : "text-c08 hover:bg-c12 hover:text-c07",
				"focus-visible:ring-2 focus-visible:ring-c07/40 focus-visible:outline-none",
				"disabled:pointer-events-none disabled:opacity-50",
				className,
			)}
		>
			{copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
		</button>
	);
}

/** 单行路径 + 复制按钮。 */
export function PathLine({ path }: { path: string }): ReactElement {
	return (
		<div className="mt-1 flex items-start gap-2">
			<code className="min-w-0 flex-1 break-all font-mono text-xs text-c08">{path}</code>
			<CopyButton text={path} />
		</div>
	);
}
