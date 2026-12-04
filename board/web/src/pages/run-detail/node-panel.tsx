import type { ReactElement, ReactNode } from "react";
import type { NodeState, RunDetail, WorkflowNode } from "@possicode/kora-wf-board-contract";
import { ArtifactPath, Badge, Button, Callout, IconButton } from "@src/components";
import { NODE_STATUS } from "@src/configs";
import { KoraCloseIcon, KoraWarningIcon } from "@src/icons";
import { StepHistory } from "./step-history";

interface Props {
	node: WorkflowNode;
	/** 当前展示的 run；没有 run 时只展示定义。 */
	run: RunDetail | undefined;
	onRetry: () => void;
	onClose: () => void;
}

/** 右侧节点详情：定义、产物、执行历史与重跑。只读。 */
export function NodePanel({ node, run, onRetry, onClose }: Props): ReactElement {
	const state: NodeState | undefined = run?.nodes[node.id];
	const steps = (run?.steps ?? [])
		.filter((step) => step.node === node.id)
		.sort((left, right) => right.seq - left.seq);
	const status = NODE_STATUS[state?.status ?? "idle"];
	const canRetry = run !== undefined && (state?.visits ?? 0) > 0;

	return (
		<aside className="flex h-full w-96 shrink-0 flex-col border-l border-c06 bg-c05">
			<header className="flex items-start justify-between gap-2 border-b border-c06 px-4 py-3.5">
				<div className="min-w-0">
					<h2 className="truncate text-base font-semibold text-c07">{node.name ?? node.id}</h2>
					<div className="mt-1.5 flex items-center gap-2 text-xs text-c08">
						<Badge variant={status.variant} dot size="sm">
							{status.label}
						</Badge>
						{state && state.visits > 0 && <span>执行 {state.visits} 次</span>}
					</div>
				</div>
				<IconButton label="关闭" onClick={onClose}>
					<KoraCloseIcon className="size-4" />
				</IconButton>
			</header>

			<div className="flex-1 space-y-5 overflow-y-auto p-4 text-sm">
				{state?.status === "waiting" && (
					<Callout tone="warning" className="space-y-1 p-3">
						<div className="flex items-center gap-1.5 font-medium">
							<KoraWarningIcon className="size-4 shrink-0" />
							等待回答
						</div>
						<p className="whitespace-pre-wrap">{state.question}</p>
						<p className="text-xs opacity-80">请到 agent 会话中回答。</p>
					</Callout>
				)}
				{state?.status === "failed" && (
					<Callout tone="danger" className="space-y-1 p-3">
						<div className="font-medium">失败原因</div>
						<p className="whitespace-pre-wrap">{state.error}</p>
					</Callout>
				)}

				<Section title="定义">
					<Row label="id" value={node.id} mono />
					<Row label="skill" value={node.skill} mono />
					{node.branch ? (
						<Row
							label="分支"
							value={Object.entries(node.branch)
								.map(([key, target]) => `${key} → ${target === "$end" ? "结束" : target}`)
								.join("\n")}
							mono
						/>
					) : (
						<Row label="下一步" value={node.next ?? "结束"} mono />
					)}
					{node.max_visits !== undefined && <Row label="最多执行" value={`${node.max_visits} 次`} />}
				</Section>

				<Section title="产物">
					{Object.keys(node.outputs).length === 0 ? (
						<p className="text-c08">无</p>
					) : (
						<ul className="space-y-1.5">
							{Object.entries(node.outputs).map(([name, spec]) => {
								const produced = state?.outputs[name];
								return (
									<li
										key={name}
										className="rounded-md border border-c06 px-2.5 py-2 transition-colors duration-200 hover:bg-c12"
									>
										<ArtifactPath name={name} path={produced?.path} note={run ? "未产出" : undefined}>
											<span className="shrink-0 text-[11px] text-c08">
												{spec.type === "directory" ? "目录" : "文件"}
											</span>
											{spec.required && <Badge size="sm">必需</Badge>}
										</ArtifactPath>
									</li>
								);
							})}
						</ul>
					)}
				</Section>

				{run && (
					<Section title="执行历史">
						<StepHistory steps={steps} />
					</Section>
				)}
			</div>

			{run && (
				<footer className="border-t border-c06 p-4">
					<Button
						disabled={!canRetry}
						onClick={onRetry}
						title={canRetry ? undefined : "该节点在当前 run 中尚未执行，不能重跑"}
						className="w-full"
					>
						从此节点重跑
					</Button>
				</footer>
			)}
		</aside>
	);
}

function Section({ title, children }: { title: string; children: ReactNode }): ReactElement {
	return (
		<section>
			<h3 className="mb-2 text-xs font-semibold tracking-wide text-c08">{title}</h3>
			{children}
		</section>
	);
}

function Row({ label, value, mono = false }: { label: string; value: string; mono?: boolean }): ReactElement {
	return (
		<div className="flex gap-3 py-0.5">
			<span className="w-16 shrink-0 text-c08">{label}</span>
			<span className={mono ? "font-mono break-all whitespace-pre-wrap text-c07" : "whitespace-pre-wrap text-c07"}>
				{value}
			</span>
		</div>
	);
}
