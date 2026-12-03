import type { ReactElement } from "react";
import type { Step } from "@possicode/kora-wf-board-contract";
import { formatTime } from "../format.ts";
import { NODE_STATUS } from "../status.ts";
import { Badge } from "../ui/badge.tsx";
import { PathLine } from "../ui/copy-button.tsx";
import { cx } from "../lib/cx.ts";

/**
 * 节点执行历史。StepStatus 是 NodeStatus 的子集，这里直接查 NODE_STATUS；
 * 名字说的是节点，语义对 step 同样适用。
 */
export function StepHistory({ steps }: { steps: Step[] }): ReactElement {
	if (steps.length === 0) return <p className="text-c08">尚未执行</p>;
	return (
		<ol className="space-y-2">
			{steps.map((step) => (
				<StepItem key={step.seq} step={step} />
			))}
		</ol>
	);
}

function StepItem({ step }: { step: Step }): ReactElement {
	const status = NODE_STATUS[step.status];
	const superseded = step.superseded_by !== undefined;
	return (
		<li className={cx("rounded-lg border border-c06 p-2.5", superseded && "opacity-50")}>
			<div className="flex flex-wrap items-center gap-1.5">
				<span className="font-mono text-xs text-c08">#{step.seq}</span>
				<Badge variant={status.variant} dot size="sm">
					{status.label}
				</Badge>
				{step.branch && <Badge size="sm">分支 {step.branch}</Badge>}
				{superseded && <Badge size="sm">已被 #{step.superseded_by} 重跑作废</Badge>}
			</div>
			<div className="mt-1.5 text-xs text-c08">
				{formatTime(step.started_at)}
				{step.finished_at && ` → ${formatTime(step.finished_at)}`}
			</div>
			{step.error && <p className="mt-1 text-xs break-all whitespace-pre-wrap text-c11">{step.error}</p>}
			{step.interactions.map((item, index) => (
				<div key={index} className="mt-1.5 rounded-md bg-c12 p-2 text-xs">
					<div className="text-c07">问：{item.question}</div>
					<div className="mt-0.5 text-c08">答：{item.answer ?? "（未回答）"}</div>
				</div>
			))}
			{Object.entries(step.outputs ?? {}).map(([name, record]) => (
				<div key={name} className="mt-1 text-xs">
					<span className="font-mono text-c07">{name}</span>
					<PathLine path={record.path} />
				</div>
			))}
		</li>
	);
}
