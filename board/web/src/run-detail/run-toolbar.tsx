import { Link } from "react-router";
import type { RunDetail } from "@possicode/kora-wf-board-contract";
import { RUN_STATUS } from "../status.ts";
import { Badge } from "../ui/badge.tsx";
import { CopyButton } from "../ui/copy-button.tsx";

interface Props {
  runId: string;
  /** 详情就绪前只展示 run_id 与加载态。 */
  detail: RunDetail | undefined;
  loading: boolean;
  onContinue: () => void;
}

/** 详情页顶栏：返回、工作流名、run_id、状态与继续。 */
export function RunToolbar({ runId, detail, loading, onContinue }: Props) {
  return (
    <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 bg-white px-4 py-2">
      <Link to="/" className="text-sm text-slate-500 hover:text-slate-800">
        ← 运行记录
      </Link>
      {detail ? (
        <>
          <span className="font-mono font-semibold text-slate-900">{detail.workflow.id}</span>
          {detail.workflow.description && (
            <span className="hidden truncate text-sm text-slate-500 md:inline">
              {detail.workflow.description}
            </span>
          )}
        </>
      ) : loading ? (
        <span className="text-sm text-slate-400">加载中…</span>
      ) : null}

      <div className="ml-auto flex items-center gap-2">
        <span className="text-xs text-slate-400">run</span>
        <code className="font-mono text-xs text-slate-700">{runId}</code>
        <CopyButton text={runId} />
        {detail && (
          <Badge className={RUN_STATUS[detail.status].badge}>{RUN_STATUS[detail.status].label}</Badge>
        )}
        {detail?.status === "active" && (
          <button
            type="button"
            onClick={onContinue}
            className="rounded border border-slate-300 px-3 py-1 text-sm text-slate-700 hover:bg-slate-100"
          >
            继续
          </button>
        )}
      </div>
    </div>
  );
}
