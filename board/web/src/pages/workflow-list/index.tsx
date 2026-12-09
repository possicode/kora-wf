import type { ReactElement } from "react";
import { Link } from "react-router";
import type { BoardOverview, RunSummary } from "@possicode/kora-wf-board-contract";
import { fetchOverview } from "@src/apis";
import { Badge, CopyButton, EmptyState } from "@src/components";
import { useLiveResource } from "@src/hooks";
import { KoraArrowIcon, KoraBackIcon, KoraFlowIcon } from "@src/icons";
import { formatTime } from "@src/utils";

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

/**
 * 工作流列表：数据与「新建运行」下拉同源（/api/overview 的 workflows），
 * run 变化时一并重拉，保证运行次数是最新的。
 */
export function WorkflowListPage(): ReactElement {
	const { data: overview, loading } = useLiveResource<BoardOverview>(null, fetchOverview);

	if (loading && !overview) {
		return <EmptyState className="flex-1">加载中…</EmptyState>;
	}
	if (!overview) {
		return <EmptyState className="flex-1">加载失败，请稍后重试</EmptyState>;
	}

	const { workspace, workflows, runs } = overview;
	const stats = runStats(runs);

	return (
		<div className="flex-1 overflow-y-auto">
			<div className="mx-auto flex w-full max-w-5xl flex-col gap-5 p-6">
				<div>
					<Link
						to="/"
						className="inline-flex items-center gap-1 rounded-md text-sm text-c08 transition-colors duration-200 hover:text-c07 focus-visible:ring-2 focus-visible:ring-c07/40 focus-visible:outline-none"
					>
						<KoraBackIcon className="size-4" />
						运行记录
					</Link>
					<h2 className="mt-3 text-lg font-semibold text-c07">工作流</h2>
					<p className="mt-0.5 text-sm text-c08">工作流目录中可用的工作流，点击查看流程图与节点定义。</p>
				</div>

				<section className="overflow-hidden rounded-xl border border-c06 bg-c05 shadow-card">
					<header className="flex items-center gap-2 border-b border-c06 px-4 py-2.5">
						<h3 className="shrink-0 text-[13px] font-medium text-c07">可用工作流</h3>
						<Badge size="sm">{workflows.length}</Badge>
						{workspace.workflow_dir && (
							<span className="ml-auto flex min-w-0 items-center gap-1.5">
								<code
									className="min-w-0 truncate font-mono text-xs text-c08"
									title={workspace.workflow_dir}
								>
									{workspace.workflow_dir}
								</code>
								<CopyButton text={workspace.workflow_dir} title="复制工作流目录" />
							</span>
						)}
					</header>

					{workspace.workflow_dir === null ? (
						<EmptyState>
							<span>
								未安装 kora-wf 技能，先运行{" "}
								<code className="font-mono text-xs text-c07">kora-wf install</code>
							</span>
						</EmptyState>
					) : workflows.length === 0 ? (
						<EmptyState>工作流目录中还没有可用的工作流。</EmptyState>
					) : (
						<ul className="divide-y divide-c06">
							{workflows.map((workflow) => {
								const stat = stats.get(workflow.id);
								const paramCount = Object.keys(workflow.params).length;
								return (
									<li key={workflow.id}>
										<Link
											to={`/workflows/${workflow.id}`}
											className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors duration-200 hover:bg-c12 focus:bg-c12 focus:outline-none"
										>
											<span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-c03 text-c01">
												<KoraFlowIcon className="size-4" />
											</span>
											<span className="min-w-0">
												<span className="block truncate font-mono text-sm text-c07">{workflow.id}</span>
												<span className="block truncate text-xs text-c08">
													{workflow.description ?? "无描述"}
												</span>
											</span>
											<span className="ml-auto shrink-0 text-right">
												<span className="block text-xs text-c08">
													参数 <span className="text-c07 tabular-nums">{paramCount}</span>
													<span className="mx-1.5">·</span>
													运行 <span className="text-c07 tabular-nums">{stat?.count ?? 0}</span> 次
												</span>
												<span className="block text-xs text-c08">
													{stat ? `最近 ${formatTime(stat.latest)}` : "尚未运行"}
												</span>
											</span>
											<KoraArrowIcon className="size-4 shrink-0 text-c08" />
										</Link>
									</li>
								);
							})}
						</ul>
					)}
				</section>
			</div>
		</div>
	);
}
