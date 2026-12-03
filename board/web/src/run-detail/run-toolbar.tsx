import type { ReactElement } from "react";
import { Link } from "react-router";
import type { RunDetail } from "@possicode/kora-wf-board-contract";
import { RUN_STATUS } from "../status.ts";
import { Badge } from "../ui/badge.tsx";
import { Button } from "../ui/button.tsx";
import { CopyButton } from "../ui/copy-button.tsx";
import { BackIcon } from "../ui/icons.tsx";

interface Props {
	runId: string;
	/** 详情就绪前只展示 run_id 与加载态。 */
	detail: RunDetail | undefined;
	loading: boolean;
	onContinue: () => void;
}

/** 详情页顶栏：返回、工作流名、run_id、状态与继续。 */
export function RunToolbar({ runId, detail, loading, onContinue }: Props): ReactElement {
	return (
		<div className="flex flex-wrap items-center gap-3 border-b border-c06 bg-c05 px-4 py-2">
			<Link
				to="/"
				className="inline-flex items-center gap-1 rounded-md text-sm text-c08 transition-colors duration-200 hover:text-c07"
			>
				<BackIcon className="size-4" />
				运行记录
			</Link>
			{detail ? (
				<>
					<span className="font-mono font-semibold text-c07">{detail.workflow.id}</span>
					{detail.workflow.description && (
						<span className="hidden truncate text-sm text-c08 md:inline">{detail.workflow.description}</span>
					)}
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
