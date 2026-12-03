import { useState, type ReactElement } from "react";
import { CheckIcon, CopyIcon } from "@src/icons";
import { Button } from "./button";
import { IconButton } from "./icon-button";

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
		<IconButton
			label={copied ? "已复制" : "复制"}
			active={copied}
			disabled={disabled}
			onClick={() => void copy()}
			className={className}
		>
			{copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
		</IconButton>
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
