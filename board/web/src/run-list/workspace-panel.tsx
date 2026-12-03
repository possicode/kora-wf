import type { WorkspaceInfo } from "@possicode/kora-wf-board-contract";
import { CopyButton } from "../ui/copy-button.tsx";

/** 列表页顶部的工作区 / 工作流目录两行。 */
export function WorkspacePanel({ workspace }: { workspace: WorkspaceInfo }) {
  return (
    <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
      <AddressRow label="工作区" value={workspace.root} />
      {workspace.workflow_dir ? (
        <AddressRow label="工作流目录" value={workspace.workflow_dir} />
      ) : (
        <div className="flex items-center gap-3 px-4 py-2 text-sm">
          <span className="w-20 shrink-0 text-slate-500">工作流目录</span>
          <span className="text-slate-600">
            未安装 kora-wf 技能，先运行 <code className="font-mono text-xs">kora-wf install</code>
          </span>
        </div>
      )}
    </div>
  );
}

function AddressRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center gap-3 px-4 py-2 text-sm">
      <span className="w-20 shrink-0 text-slate-500">{label}</span>
      <code className="min-w-0 flex-1 truncate font-mono text-xs text-slate-700" title={value}>
        {value}
      </code>
      <CopyButton text={value} />
    </div>
  );
}
