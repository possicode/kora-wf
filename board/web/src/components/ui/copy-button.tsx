import { useState, type ReactElement } from "react";
import { KoraCheckIcon, KoraCopyIcon } from "@src/icons";
import { Button } from "./button";
import { IconButton } from "./icon-button";

interface CopyButtonProps {
	text: string;
	/** 传入则按次按钮形态展示「图标 + 文字」，缺省为纯图标按钮 */
	label?: string;
	/** 纯图标形态下的悬停提示，缺省为「复制」 */
	title?: string;
	disabled?: boolean;
	className?: string;
}

/** 复制按钮；剪贴板不可用（非安全上下文等）时不响应。 */
export function CopyButton({ text, label, title, disabled = false, className }: CopyButtonProps): ReactElement {
	const [copied, setCopied] = useState(false);

	const copy = async () => {
		if (!navigator.clipboard) return;
		try {
			await navigator.clipboard.writeText(text);
		} catch {
			return;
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
					copied ? <KoraCheckIcon className="size-3.5" /> : <KoraCopyIcon className="size-3.5" />
				}
				className={className}
			>
				{copied ? "已复制" : label}
			</Button>
		);
	}

	return (
		<IconButton
			label={copied ? "已复制" : title ?? "复制"}
			active={copied}
			disabled={disabled}
			onClick={() => void copy()}
			className={className}
		>
			{copied ? <KoraCheckIcon className="size-3.5" /> : <KoraCopyIcon className="size-3.5" />}
		</IconButton>
	);
}
