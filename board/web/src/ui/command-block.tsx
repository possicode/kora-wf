import type { ReactElement } from "react";
import { CopyButton } from "./copy-button.tsx";

interface Props {
	command: string;
	workspaceRoot: string;
	disabled?: boolean;
}

/**
 * 指令弹窗的公共块：工作目录提示 + 复制按钮 + 指令块。
 * 指令块固定深色：亮色下与浅色内容拉开层次，暗色下与浮层底接近，双主题观感一致。
 */
export function CommandBlock({ command, workspaceRoot, disabled = false }: Props): ReactElement {
	return (
		<div>
			<div className="mb-1.5 flex items-center justify-between gap-2">
				<span className="text-xs text-c08">在以下工作目录的 agent 会话中粘贴：</span>
				<CopyButton text={command} label="复制指令" disabled={disabled} />
			</div>
			<code className="mb-2 block break-all font-mono text-xs text-c08">{workspaceRoot}</code>
			<pre className="rounded-lg bg-[#14171c] p-3.5 font-mono text-[13px] leading-relaxed break-all whitespace-pre-wrap text-[#e8ebf1]">
				{command}
			</pre>
		</div>
	);
}
