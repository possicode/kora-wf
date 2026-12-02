import { continueCommand, retryCommand } from "../command.ts";
import { CopyButton } from "./CopyButton.tsx";
import { Modal } from "./Modal.tsx";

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
export function CommandDialog({ request, workspaceRoot, onClose }: Props) {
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
        <p className="rounded bg-amber-50 p-2 text-amber-800">{hint}</p>
        <div>
          <div className="mb-1 flex items-center justify-between">
            <span className="text-xs text-slate-500">在以下工作目录的 agent 会话中粘贴：</span>
            <CopyButton text={command} label="复制指令" />
          </div>
          <code className="mb-2 block break-all text-xs text-slate-500">{workspaceRoot}</code>
          <pre className="rounded bg-slate-900 p-3 font-mono text-sm whitespace-pre-wrap text-slate-100">
            {command}
          </pre>
        </div>
      </div>
    </Modal>
  );
}
