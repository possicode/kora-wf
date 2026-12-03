import { CopyButton } from "./copy-button.tsx";

interface Props {
  command: string;
  workspaceRoot: string;
  disabled?: boolean;
}

/** 指令弹窗的公共块：工作目录提示 + 复制按钮 + 指令块。 */
export function CommandBlock({ command, workspaceRoot, disabled = false }: Props) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <span className="text-xs text-slate-500">在以下工作目录的 agent 会话中粘贴：</span>
        <CopyButton text={command} label="复制指令" disabled={disabled} />
      </div>
      <code className="mb-2 block break-all text-xs text-slate-500">{workspaceRoot}</code>
      <pre className="rounded bg-slate-900 p-3 font-mono text-sm whitespace-pre-wrap text-slate-100">
        {command}
      </pre>
    </div>
  );
}
