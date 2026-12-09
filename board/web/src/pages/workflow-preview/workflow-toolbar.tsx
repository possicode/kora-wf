import type { ReactElement } from "react";
import { Link } from "react-router";
import type { WorkflowDetail } from "@possicode/kora-wf-board-contract";
import { Badge, Button, CopyButton } from "@src/components";
import { KoraBackIcon, KoraPlusIcon } from "@src/icons";

interface Props {
	workflowId: string;
	/** 定义就绪前只展示 workflow id 与加载态。 */
	detail: WorkflowDetail | null;
	loading: boolean;
	onCreateRun: () => void;
}

/** 预览页顶栏：返回运行记录、工作流 id 与描述、节点数、定义文件与新建运行。 */
export function WorkflowToolbar({ workflowId, detail, loading, onCreateRun }: Props): ReactElement {
	const fileName = detail?.source.split(/[\\/]/).pop();

	return (
		<div className="flex min-h-12 flex-wrap items-center gap-3 border-b border-c06 bg-c05 px-4">
			<Link
				to="/"
				className="inline-flex items-center gap-1 rounded-md text-sm text-c08 transition-colors duration-200 hover:text-c07 focus-visible:ring-2 focus-visible:ring-c07/40 focus-visible:outline-none"
			>
				<KoraBackIcon className="size-4" />
				运行记录
			</Link>
			<span className="font-mono font-semibold text-c07">{workflowId}</span>
			{detail?.workflow.description ? (
				<span className="hidden min-w-0 max-w-md truncate text-sm text-c08 md:block">
					{detail.workflow.description}
				</span>
			) : loading ? (
				<span className="text-sm text-c08">加载中…</span>
			) : null}

			<div className="ml-auto flex min-w-0 items-center gap-2">
				{detail && <Badge size="sm">{detail.workflow.nodes.length} 个节点</Badge>}
				{detail && (
					<>
						<span className="hidden text-xs text-c08 xl:inline">定义</span>
						<code
							className="hidden max-w-48 truncate font-mono text-xs text-c07 xl:inline"
							title={detail.source}
						>
							{fileName}
						</code>
						<CopyButton text={detail.source} title="复制定义文件路径" />
					</>
				)}
				<Button size="sm" onClick={onCreateRun} prefix={<KoraPlusIcon className="size-3.5" />}>
					新建运行
				</Button>
			</div>
		</div>
	);
}
