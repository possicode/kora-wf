import type { ReactElement, ReactNode } from "react";
import { CopyButton } from "./copy-button";

interface Props {
	/** 产物名（主信息，常驻展示） */
	name: string;
	/** 完整路径；仅用于复制，不在界面上展示 */
	path?: string;
	/** 无路径时的替代说明，如「未产出」 */
	note?: string;
	/** 名称与复制按钮之间的附加信息（类型、必需等） */
	children?: ReactNode;
}

/** 产物行：展示名称与附加信息，完整路径仅通过复制按钮获取。 */
export function ArtifactPath({ name, path, note, children }: Props): ReactElement {
	return (
		<div className="flex items-center gap-1.5">
			<span className="min-w-0 flex-1 truncate font-mono text-[13px] text-c07">{name}</span>
			{children}
			{path ? (
				<CopyButton text={path} title="复制路径" />
			) : note ? (
				<span className="shrink-0 text-[11px] text-c08">{note}</span>
			) : null}
		</div>
	);
}
