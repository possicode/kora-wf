import type { ReactElement } from "react";
import type { RunSummary, WorkflowSummary } from "@possicode/kora-wf-board-contract";
import { Badge } from "@src/components";
import { cx, formatTime } from "@src/utils";

/** 取每个工作流最近一次 run 的创建时间；runs 已按创建时间倒序。 */
function latestRunByWorkflow(runs: RunSummary[]): Map<string, string> {
	const latest = new Map<string, string>();
	for (const run of runs) {
		if (!latest.has(run.workflow_id)) latest.set(run.workflow_id, run.created_at);
	}
	return latest;
}

interface Props {
	workflows: WorkflowSummary[];
	runs: RunSummary[];
	selectedId: string;
	onSelect: (workflowId: string) => void;
}

/** 预览页左栏：纵向工作流卡片，点击切换右侧流程图；统计随 run 变化刷新。 */
export function WorkflowRail({ workflows, runs, selectedId, onSelect }: Props): ReactElement {
	const latestRuns = latestRunByWorkflow(runs);

	return (
		<aside className="flex w-64 shrink-0 flex-col border-r border-c06 bg-c05">
			<header className="flex min-h-12 items-center gap-2 px-4">
				<h2 className="text-[13px] font-medium text-c07">工作流</h2>
				<Badge size="sm">{workflows.length}</Badge>
			</header>

			<div className="flex-1 space-y-1 overflow-y-auto p-2">
				{workflows.map((workflow) => {
					const lastRun = latestRuns.get(workflow.id);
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
							</span>
							<span className="mt-0.5 block text-xs text-c08">
								{lastRun ? `最近 ${formatTime(lastRun)}` : "尚未运行"}
							</span>
						</button>
					);
				})}
			</div>
		</aside>
	);
}
