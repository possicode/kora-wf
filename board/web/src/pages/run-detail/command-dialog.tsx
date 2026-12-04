import type { ReactElement } from "react";
import { Callout, CommandBlock, Modal } from "@src/components";
import { KoraWarningIcon } from "@src/icons";
import { continueCommand, retryCommand } from "@src/utils";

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
				<Callout tone="warning" className="flex items-start gap-1.5 p-2.5 text-[13px]">
					<KoraWarningIcon className="mt-px size-4 shrink-0" />
					{hint}
				</Callout>
				<CommandBlock command={command} workspaceRoot={workspaceRoot} />
			</div>
		</Modal>
	);
}
