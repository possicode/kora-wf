import { useState, type ReactElement } from "react";
import { Link, useParams } from "react-router";
import { EmptyState } from "@src/components";
import { CommandDialog, type CommandRequest } from "./command-dialog";
import { FlowGraph } from "./flow";
import { NodePanel } from "./node-panel";
import { RunToolbar } from "./run-toolbar";
import { useRunDetail } from "./use-run-detail";

/** run 详情：按 run 快照画图并叠加节点状态；run_id 只展示，不可切换。 */
export function RunDetailPage(): ReactElement {
	const { runId = "" } = useParams();
	// runId 变化时重建视图，避免沿用上一个 run 的节点选中与弹窗状态
	return <RunDetailView key={runId} runId={runId} />;
}

function RunDetailView({ runId }: { runId: string }): ReactElement {
	const { detail, loading } = useRunDetail(runId);
	const [selectedNode, setSelectedNode] = useState<string | null>(null);
	const [dialog, setDialog] = useState<CommandRequest | null>(null);
	const node = detail?.workflow.nodes.find((item) => item.id === selectedNode);

	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<RunToolbar
				runId={runId}
				detail={detail ?? undefined}
				loading={loading}
				onContinue={() => setDialog({ kind: "continue", runId })}
			/>

			<div className="flex min-h-0 flex-1">
				<main className="relative min-w-0 flex-1 bg-c04">
					{detail ? (
						<FlowGraph
							workflow={detail.workflow}
							states={detail.nodes}
							selected={selectedNode}
							onSelect={setSelectedNode}
						/>
					) : (
						<EmptyState className="h-full">
							{loading ? (
								"加载中…"
							) : (
								<>
									<p>无法加载该 run</p>
									<Link to="/" className="text-c01 hover:underline">
										返回运行记录
									</Link>
								</>
							)}
						</EmptyState>
					)}
				</main>

				{node && detail && (
					<NodePanel
						key={node.id}
						node={node}
						run={detail}
						onClose={() => setSelectedNode(null)}
						onRetry={() => setDialog({ kind: "retry", runId: detail.run_id, nodeId: node.id })}
					/>
				)}
			</div>

			{dialog && detail && (
				<CommandDialog request={dialog} workspaceRoot={detail.workspace_root} onClose={() => setDialog(null)} />
			)}
		</div>
	);
}
