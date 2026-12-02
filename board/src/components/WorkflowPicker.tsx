import type { WorkflowSummary } from "../api.ts";
import { RunBadge, formatTime } from "../status.tsx";

interface Props {
  workflows: WorkflowSummary[];
  onSelect: (id: string) => void;
}

/** 多个工作流时的选择页。 */
export function WorkflowPicker({ workflows, onSelect }: Props) {
  return (
    <div className="mx-auto max-w-5xl p-8">
      <h2 className="mb-4 text-lg font-semibold text-slate-800">选择工作流</h2>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {workflows.map((workflow) => (
          <button
            key={workflow.id}
            type="button"
            onClick={() => onSelect(workflow.id)}
            className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-blue-400 hover:shadow"
          >
            <span className="font-mono text-base font-semibold text-slate-900">{workflow.id}</span>
            <span className="min-h-10 text-sm text-slate-600">
              {workflow.description ?? "（无描述）"}
            </span>
            <span className="flex items-center gap-2 text-xs text-slate-500">
              {workflow.latest_run ? (
                <>
                  <RunBadge status={workflow.latest_run.status} />
                  最近一次 {formatTime(workflow.latest_run.created_at)}
                </>
              ) : (
                "尚未运行"
              )}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
