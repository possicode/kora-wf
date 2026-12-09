import { useState, type ReactElement } from "react";
import { Link, useParams } from "react-router";
import { EmptyState, FlowGraph, NodePanel } from "@src/components";
import { useWorkflowDetail } from "./use-workflow-detail";
import { WorkflowToolbar } from "./workflow-toolbar";

/** 工作流详情：只画工作流目录中的定义，不叠加任何运行状态；点节点看定义。 */
export function WorkflowDetailPage(): ReactElement {
	const { workflowId = "" } = useParams();
	// workflowId 变化时重建视图，避免沿用上一个工作流的节点选中
	return <WorkflowDetailView key={workflowId} workflowId={workflowId} />;
}

function WorkflowDetailView({ workflowId }: { workflowId: string }): ReactElement {
	const { detail, loading } = useWorkflowDetail(workflowId);
	const [selectedNode, setSelectedNode] = useState<string | null>(null);
	const nodes = detail?.workflow.nodes ?? [];
	const node = nodes.find((item) => item.id === selectedNode);

	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<WorkflowToolbar workflowId={workflowId} detail={detail ?? undefined} loading={loading} />

			<div className="flex min-h-0 flex-1">
				<main className="relative min-w-0 flex-1 bg-c04">
					{detail ? (
						<FlowGraph workflow={detail.workflow} selected={selectedNode} onSelect={setSelectedNode} />
					) : (
						<EmptyState className="h-full">
							{loading ? (
								"加载中…"
							) : (
								<>
									<p>无法加载该工作流</p>
									<Link to="/workflows" className="text-c01 hover:underline">
										返回工作流列表
									</Link>
								</>
							)}
						</EmptyState>
					)}
				</main>

				{node && (
					<NodePanel
						key={node.id}
						node={node}
						entry={nodes[0]?.id === node.id}
						onClose={() => setSelectedNode(null)}
					/>
				)}
			</div>
		</div>
	);
}
