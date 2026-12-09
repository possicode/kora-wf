import type { ReactElement } from "react";
import { Link } from "react-router";
import type { WorkflowDetail } from "@possicode/kora-wf-board-contract";
import { Badge, CopyButton } from "@src/components";
import { KoraBackIcon } from "@src/icons";

interface Props {
	workflowId: string;
	/** 详情就绪前只展示 workflow id 与加载态。 */
	detail: WorkflowDetail | undefined;
	loading: boolean;
}

/** 工作流详情顶栏：返回、工作流 id 与描述、节点数、定义文件。与 run 详情顶栏同构，不含状态。 */
export function WorkflowToolbar({ workflowId, detail, loading }: Props): ReactElement {
	const fileName = detail?.source.split(/[\\/]/).pop();

	return (
		<div className="flex flex-wrap items-center gap-3 border-b border-c06 bg-c05 px-4 py-2">
			<Link
				to="/workflows"
				className="inline-flex items-center gap-1 rounded-md text-sm text-c08 transition-colors duration-200 hover:text-c07 focus-visible:ring-2 focus-visible:ring-c07/40 focus-visible:outline-none"
			>
				<KoraBackIcon className="size-4" />
				工作流
			</Link>
			<span className="font-mono font-semibold text-c07">{workflowId}</span>
			{detail?.workflow.description ? (
				<span className="hidden truncate text-sm text-c08 md:inline">{detail.workflow.description}</span>
			) : loading ? (
				<span className="text-sm text-c08">加载中…</span>
			) : null}

			{detail && (
				<div className="ml-auto flex min-w-0 items-center gap-2">
					<Badge size="sm">{detail.workflow.nodes.length} 个节点</Badge>
					<span className="text-xs text-c08">定义</span>
					<code className="truncate font-mono text-xs text-c07" title={detail.source}>
						{fileName}
					</code>
					<CopyButton text={detail.source} title="复制定义文件路径" />
				</div>
			)}
		</div>
	);
}
