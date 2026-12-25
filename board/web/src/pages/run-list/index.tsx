import { useState, type ReactElement } from "react";
import { Link } from "react-router";
import { Badge, Button, EmptyState, NewRunDialog, Pagination, buttonCls } from "@src/components";
import { RUN_STATUS } from "@src/configs";
import { KoraArrowIcon, KoraFlowIcon, KoraPlusIcon } from "@src/icons";
import { formatTime } from "@src/utils";
import { useRunList } from "./use-run-list";
import { WorkspacePanel } from "./workspace-panel";

/** 首页：工作区信息 + run 记录列表；新建入口在右上角。 */
export function RunListPage(): ReactElement {
	const { overview, loading, onPageChange } = useRunList();
	const [creating, setCreating] = useState(false);

	if (loading && !overview) {
		return <EmptyState className="flex-1">加载中…</EmptyState>;
	}
	if (!overview) {
		return <EmptyState className="flex-1">加载失败，请稍后重试</EmptyState>;
	}

	const { workspace, workflows, runs } = overview;
	const canCreate = workflows.length > 0;
	const hasPagination = overview.total_pages > 1;

	return (
		<div className="flex-1 overflow-y-auto">
			<div className="mx-auto flex w-full max-w-5xl flex-col gap-5 p-6">
				<div className="flex items-start justify-between gap-4">
					<div>
						<h2 className="text-lg font-semibold text-c07">运行记录</h2>
						<p className="mt-0.5 text-sm text-c08">点击任意记录进入运行详情。</p>
					</div>
					<div className="flex shrink-0 items-center gap-2">
						<Link to="/workflows" className={buttonCls("secondary", "sm")}>
							<KoraFlowIcon className="size-3.5" />
							工作流
						</Link>
						<Button
							size="sm"
							disabled={!canCreate}
							onClick={() => setCreating(true)}
							title={canCreate ? undefined : "当前没有可用的工作流"}
							prefix={<KoraPlusIcon className="size-3.5" />}
						>
							新建
						</Button>
					</div>
				</div>

				<WorkspacePanel workspace={workspace} />

				<section className="overflow-hidden rounded-xl border border-c06 bg-c05 shadow-card">
					<header className="flex items-center gap-2 border-b border-c06 px-4 py-2.5">
						<h3 className="text-[13px] font-medium text-c07">本工作区 run</h3>
						<Badge size="sm">{overview.total}</Badge>
						<span className="ml-auto text-xs text-c08">engine 上报后自动刷新</span>
					</header>
					{runs.length === 0 ? (
						<EmptyState>
							{canCreate
								? "还没有运行记录。点击右上角「新建」，选择工作流并复制启动指令。"
								: "还没有运行记录。"}
						</EmptyState>
					) : (
						<ul className="divide-y divide-c06">
							{runs.map((run) => (
								<li key={run.run_id}>
									<Link
										to={`/runs/${run.run_id}`}
										className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors duration-200 hover:bg-c12 focus:bg-c12 focus:outline-none"
									>
										<Badge variant={RUN_STATUS[run.status].variant} dot>
											{RUN_STATUS[run.status].label}
										</Badge>
										<span className="min-w-0">
											<span
												className="block truncate text-sm font-medium text-c07"
												title={run.title}
											>
												{run.title}
											</span>
											<span className="block truncate text-xs text-c08">
												工作流 <span className="font-mono">{run.workflow_id}</span>
											</span>
										</span>
										<span className="ml-auto shrink-0 text-right">
											<span className="block text-xs text-c08">
												当前节点 <span className="font-mono text-c07">{run.current_node}</span>
											</span>
											<span className="block text-xs text-c08">{formatTime(run.created_at)}</span>
										</span>
										<KoraArrowIcon className="size-4 shrink-0 text-c08" />
									</Link>
								</li>
							))}
						</ul>
					)}
					{hasPagination && (
						<footer className="flex items-center justify-between gap-3 border-t border-c06 px-4 py-2.5">
							<span className="text-xs text-c08">
								共 <span className="tabular-nums text-c07">{overview.total}</span> 条
							</span>
							<Pagination
								page={overview.page}
								totalPages={overview.total_pages}
								onChange={onPageChange}
							/>
						</footer>
					)}
				</section>
			</div>

			{creating && (
				<NewRunDialog
					workflows={workflows}
					workspaceRoot={workspace.root}
					onClose={() => setCreating(false)}
				/>
			)}
		</div>
	);
}
