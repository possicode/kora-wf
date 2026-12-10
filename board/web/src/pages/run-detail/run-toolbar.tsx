import type { ReactElement } from "react";
import { Link } from "react-router";
import type { RunDetail } from "@possicode/kora-wf-board-contract";
import { Badge, Button, CopyButton } from "@src/components";
import { RUN_STATUS } from "@src/configs";
import { KoraBackIcon } from "@src/icons";

interface Props {
	runId: string;
	/** 详情就绪前只展示 run_id 与加载态。 */
	detail: RunDetail | undefined;
	loading: boolean;
	onContinue: () => void;
}

/** 详情页顶栏：返回、运行标题、工作流、run_id、状态与继续。 */
export function RunToolbar({ runId, detail, loading, onContinue }: Props): ReactElement {
	return (
		<div className="flex flex-wrap items-center gap-3 border-b border-c06 bg-c05 px-4 py-2">
			<Link
				to="/"
				className="inline-flex items-center gap-1 rounded-md text-sm text-c08 transition-colors duration-200 hover:text-c07"
			>
				<KoraBackIcon className="size-4" />
				运行记录
			</Link>
			{detail ? (
				<>
					<h1 className="min-w-0 truncate text-sm font-semibold text-c07" title={detail.title}>
						{detail.title}
					</h1>
					<span
						className="hidden shrink-0 items-center gap-1 text-xs text-c08 md:flex"
						title={detail.workflow.description}
					>
						工作流 <code className="font-mono text-c07">{detail.workflow.id}</code>
					</span>
				</>
			) : loading ? (
				<span className="text-sm text-c08">加载中…</span>
			) : null}

			<div className="ml-auto flex items-center gap-2">
				<span className="text-xs text-c08">run</span>
				<code className="font-mono text-xs text-c07">{runId}</code>
				<CopyButton text={runId} />
				{detail && (
					<Badge variant={RUN_STATUS[detail.status].variant} dot>
						{RUN_STATUS[detail.status].label}
					</Badge>
				)}
				{detail?.status === "active" && (
					<Button variant="ghost" size="sm" onClick={onContinue}>
						继续
					</Button>
				)}
			</div>
		</div>
	);
}
