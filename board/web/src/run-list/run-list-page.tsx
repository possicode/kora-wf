import { useState, type ReactElement } from "react";
import { Link } from "react-router";
import { postJson } from "../api.ts";
import type { BoardOverview } from "@possicode/kora-wf-board-contract";
import { formatTime } from "../format.ts";
import { useQuery } from "../hooks/use-query.ts";
import { useRunChanges } from "../hooks/use-run-changes.ts";
import { RUN_STATUS } from "../status.ts";
import { Badge } from "../ui/badge.tsx";
import { Button } from "../ui/button.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { ChevronRightIcon, PlusIcon } from "../ui/icons.tsx";
import { NewRunDialog } from "./new-run-dialog.tsx";
import { WorkspacePanel } from "./workspace-panel.tsx";

/** 首页：工作区信息 + run 记录列表；新建入口在右上角。 */
export function RunListPage(): ReactElement {
	const refresh = useRunChanges(null);
	const overview = useQuery("overview", () => postJson<BoardOverview>("/api/overview"), refresh);
	const [creating, setCreating] = useState(false);

	if (overview.state === "loading") {
		return <EmptyState className="flex-1">加载中…</EmptyState>;
	}
	if (overview.state === "error") {
		return <EmptyState className="flex-1">{overview.error.message}</EmptyState>;
	}

	const { workspace, workflows, runs } = overview.data;
	const canCreate = workflows.length > 0;

	return (
		<div className="flex-1 overflow-y-auto">
			<div className="mx-auto flex w-full max-w-5xl flex-col gap-5 p-6">
				<div className="flex items-start justify-between gap-4">
					<div>
						<h2 className="text-lg font-semibold text-c07">运行记录</h2>
						<p className="mt-0.5 text-sm text-c08">点击任意记录进入工作流详情。</p>
					</div>
					<Button
						size="sm"
						disabled={!canCreate}
						onClick={() => setCreating(true)}
						title={canCreate ? undefined : "当前没有可用的工作流"}
						prefix={<PlusIcon className="size-3.5" />}
						className="shrink-0"
					>
						新建
					</Button>
				</div>

				<WorkspacePanel workspace={workspace} />

				<section className="overflow-hidden rounded-xl border border-c06 bg-c05 shadow-card">
					<header className="flex items-center gap-2 border-b border-c06 px-4 py-2.5">
						<h3 className="text-[13px] font-medium text-c07">本工作区 run</h3>
						<Badge size="sm">{runs.length}</Badge>
						<span className="ml-auto text-xs text-c08">engine 上报后自动刷新</span>
					</header>
					{runs.length === 0 ? (
						<p className="p-8 text-center text-sm text-c08">
							{canCreate
								? "还没有运行记录。点击右上角「新建」，选择工作流并复制启动指令。"
								: "还没有运行记录。"}
						</p>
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
											<span className="block truncate font-mono text-sm text-c07">
												{run.run_id}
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
										<ChevronRightIcon className="size-4 shrink-0 text-c08" />
									</Link>
								</li>
							))}
						</ul>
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
