import type { ReactElement } from "react";
import type { WorkspaceInfo } from "@possicode/kora-wf-board-contract";
import { CopyButton } from "../ui/copy-button.tsx";

/** 列表页顶部的工作区 / 工作流目录两行。 */
export function WorkspacePanel({ workspace }: { workspace: WorkspaceInfo }): ReactElement {
	return (
		<div className="divide-y divide-c06 rounded-xl border border-c06 bg-c05 shadow-card">
			<AddressRow label="工作区" value={workspace.root} />
			{workspace.workflow_dir ? (
				<AddressRow label="工作流目录" value={workspace.workflow_dir} />
			) : (
				<div className="flex items-center gap-3 px-4 py-2.5 text-sm">
					<span className="w-20 shrink-0 text-c08">工作流目录</span>
					<span className="text-c08">
						未安装 kora-wf 技能，先运行 <code className="font-mono text-xs text-c07">kora-wf install</code>
					</span>
				</div>
			)}
		</div>
	);
}

function AddressRow({ label, value }: { label: string; value: string }): ReactElement {
	return (
		<div className="flex items-center gap-3 px-4 py-2.5 text-sm">
			<span className="w-20 shrink-0 text-c08">{label}</span>
			<code className="min-w-0 flex-1 truncate font-mono text-xs text-c07" title={value}>
				{value}
			</code>
			<CopyButton text={value} />
		</div>
	);
}
