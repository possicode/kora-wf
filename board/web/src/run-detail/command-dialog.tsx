import type { ReactElement } from "react";
import { continueCommand, retryCommand } from "../command.ts";
import { CommandBlock } from "../ui/command-block.tsx";
import { WarningIcon } from "../ui/icons.tsx";
import { Modal } from "../ui/modal.tsx";

export type CommandRequest =
	| { kind: "continue"; runId: string }
	| { kind: "retry"; runId: string; nodeId: string };

interface Props {
	request: CommandRequest;
	workspaceRoot: string;
	onClose: () => void;
}

const TITLES = { continue: "继续 run", retry: "从节点重跑" } as const;

/** 生成 `/kora-wf` 指令供用户复制到 agent 会话；board 自身不执行任何引擎命令。 */
export function CommandDialog({ request, workspaceRoot, onClose }: Props): ReactElement {
	const command =
		request.kind === "continue"
			? continueCommand(request.runId)
			: retryCommand(request.runId, request.nodeId);
	const hint =
		request.kind === "continue"
			? "若 agent 会话已中断，用此指令接续。"
			: "将作废该节点最近一次执行及之后的所有步骤；若 agent 正在执行该 run，其后续提交会失效。";

	return (
		<Modal title={TITLES[request.kind]} onClose={onClose}>
			<div className="space-y-4">
				<p className="flex items-start gap-1.5 rounded-lg border border-c10/40 bg-c10/10 p-2.5 text-[13px] text-[color:color-mix(in_oklab,var(--c10)_65%,var(--c07))]">
					<WarningIcon className="mt-px size-4 shrink-0" />
					{hint}
				</p>
				<CommandBlock command={command} workspaceRoot={workspaceRoot} />
			</div>
		</Modal>
	);
}
