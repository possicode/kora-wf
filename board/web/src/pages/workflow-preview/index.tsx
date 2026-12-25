import { useEffect, useState, type ReactElement } from "react";
import { Link } from "react-router";
import type { BoardOverview } from "@possicode/kora-wf-board-contract";
import { fetchOverview } from "@src/apis";
import { EmptyState, FlowGraph, NewRunDialog, NodePanel } from "@src/components";
import { useLiveResource } from "@src/hooks";
import { KoraBackIcon } from "@src/icons";
import { useWorkflowDefinition } from "./use-workflow-definition";
import { WorkflowRail } from "./workflow-rail";
import { WorkflowToolbar } from "./workflow-toolbar";

/**
 * 工作流预览：左栏卡片切换，右侧只画定义、不叠加运行状态。
 * 每次进入默认选第一个工作流，选中项不写入 URL。
 */
export function WorkflowPreviewPage(): ReactElement {
	const { data: overview, loading } = useLiveResource<BoardOverview>(null, fetchOverview);
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [selectedNode, setSelectedNode] = useState<string | null>(null);
	const [creating, setCreating] = useState(false);

	const workflows = overview?.workflows ?? [];
	const active = workflows.find((item) => item.id === selectedId) ?? workflows[0];
	const { detail, loading: detailLoading } = useWorkflowDefinition(active?.id ?? null);

	// 切换工作流时清掉节点选中，避免沿用上一张图里的节点
	useEffect(() => setSelectedNode(null), [active?.id]);

	if (loading && !overview) {
		return <EmptyState className="flex-1">加载中…</EmptyState>;
	}
	if (!overview) {
		return <EmptyState className="flex-1">加载失败，请稍后重试</EmptyState>;
	}

	const { workspace, workflow_last_run_at } = overview;

	if (!active) {
		return (
			<div className="flex-1 overflow-y-auto p-6">
				<Link
					to="/"
					className="inline-flex items-center gap-1 rounded-md text-sm text-c08 transition-colors duration-200 hover:text-c07 focus-visible:ring-2 focus-visible:ring-c07/40 focus-visible:outline-none"
				>
					<KoraBackIcon className="size-4" />
					运行记录
				</Link>
				<EmptyState className="mt-16">
					{workspace.workflow_dir === null ? (
						<span>
							未安装 kora-wf 技能，先运行{" "}
							<code className="font-mono text-xs text-c07">kora-wf install</code>
						</span>
					) : (
						"工作流目录中还没有可用的工作流。"
					)}
				</EmptyState>
			</div>
		);
	}

	const node = detail?.workflow.nodes.find((item) => item.id === selectedNode);

	return (
		<div className="flex min-h-0 flex-1">
			<WorkflowRail
				workflows={workflows}
				lastRunAt={workflow_last_run_at}
				selectedId={active.id}
				onSelect={setSelectedId}
			/>

			<div className="flex min-w-0 flex-1 flex-col">
				<WorkflowToolbar
					workflowId={active.id}
					detail={detail}
					loading={detailLoading}
					onCreateRun={() => setCreating(true)}
				/>

				<div className="flex min-h-0 flex-1">
					<main className="relative min-w-0 flex-1 bg-c04">
						{detail ? (
							<FlowGraph workflow={detail.workflow} selected={selectedNode} onSelect={setSelectedNode} />
						) : (
							<EmptyState className="h-full">
								{detailLoading ? "加载中…" : "无法加载该工作流"}
							</EmptyState>
						)}
					</main>

					{node && (
						<NodePanel
							key={node.id}
							node={node}
							entry={detail?.workflow.nodes[0]?.id === node.id}
							onClose={() => setSelectedNode(null)}
						/>
					)}
				</div>
			</div>

			{creating && (
				<NewRunDialog
					workflows={workflows}
					workspaceRoot={workspace.root}
					initialWorkflowId={active.id}
					onClose={() => setCreating(false)}
				/>
			)}
		</div>
	);
}
