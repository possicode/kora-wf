import type { ReactElement } from "react";
import type { RunSummary, WorkspaceInfo, WorkflowSummary } from "@possicode/kora-wf-board-contract";
import { Badge, CopyButton } from "@src/components";
import { cx, formatTime } from "@src/utils";

interface RunStats {
	count: number;
	/** 最近一次 run 的创建时间；runs 已按创建时间倒序。 */
	latest: string | undefined;
}

/** 按工作流统计本工作区的 run 次数与最近一次时间。 */
function runStats(runs: RunSummary[]): Map<string, RunStats> {
	const stats = new Map<string, RunStats>();
	for (const run of runs) {
		const current = stats.get(run.workflow_id);
		if (current) current.count += 1;
		else stats.set(run.workflow_id, { count: 1, latest: run.created_at });
	}
	return stats;
}

interface Props {
	workflows: WorkflowSummary[];
	runs: RunSummary[];
	workspace: WorkspaceInfo;
	selectedId: string;
	onSelect: (workflowId: string) => void;
}

/** 预览页左栏：纵向工作流卡片，点击切换右侧流程图；统计随 run 变化刷新。 */
export function WorkflowRail({ workflows, runs, workspace, selectedId, onSelect }: Props): ReactElement {
	const stats = runStats(runs);

	return (
		<aside className="flex w-64 shrink-0 flex-col border-r border-c06 bg-c05">
			<header className="flex items-center gap-2 border-b border-c06 px-4 py-2.5">
				<h2 className="text-[13px] font-medium text-c07">工作流</h2>
				<Badge size="sm">{workflows.length}</Badge>
			</header>

			<div className="flex-1 space-y-1 overflow-y-auto p-2">
				{workflows.map((workflow) => {
					const stat = stats.get(workflow.id);
					const selected = workflow.id === selectedId;
					return (
						<button
							key={workflow.id}
							type="button"
							onClick={() => onSelect(workflow.id)}
							aria-current={selected ? "true" : undefined}
							className={cx(
								"block w-full rounded-lg border px-3 py-2.5 text-left transition-colors duration-200",
								"focus-visible:ring-2 focus-visible:ring-c07/40 focus-visible:outline-none",
								selected ? "border-c01/40 bg-c03" : "border-transparent hover:bg-c12",
							)}
						>
							<span
								className={cx(
									"block truncate font-mono text-[13px]",
									selected ? "text-c01" : "text-c07",
								)}
							>
								{workflow.id}
							</span>
							<span className="mt-0.5 block truncate text-xs text-c08">
								{workflow.description ?? "无描述"}
							</span>
							<span className="mt-1 block text-xs text-c08">
								参数 <span className="text-c07 tabular-nums">{Object.keys(workflow.params).length}</span>
								<span className="mx-1.5">·</span>
								运行 <span className="text-c07 tabular-nums">{stat?.count ?? 0}</span> 次
							</span>
							<span className="mt-0.5 block text-xs text-c08">
								{stat ? `最近 ${formatTime(stat.latest)}` : "尚未运行"}
							</span>
						</button>
					);
				})}
			</div>

			{workspace.workflow_dir && (
				<footer className="flex items-center gap-1 border-t border-c06 px-3 py-2">
					<code
						className="min-w-0 flex-1 truncate font-mono text-[11px] text-c08"
						title={workspace.workflow_dir}
					>
						{workspace.workflow_dir}
					</code>
					<CopyButton text={workspace.workflow_dir} title="复制工作流目录" />
				</footer>
			)}
		</aside>
	);
}
