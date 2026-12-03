import { useState } from "react";
import { Link } from "react-router";
import { postJson } from "../api.ts";
import type { BoardOverview } from "@possicode/kora-wf-board-contract";
import { formatTime } from "../format.ts";
import { useQuery } from "../hooks/use-query.ts";
import { useRunChanges } from "../hooks/use-run-changes.ts";
import { RUN_STATUS } from "../status.ts";
import { Badge } from "../ui/badge.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { NewRunDialog } from "./new-run-dialog.tsx";
import { WorkspacePanel } from "./workspace-panel.tsx";

/** 首页：工作区信息 + run 记录列表；新建入口在右上角。 */
export function RunListPage() {
  const refresh = useRunChanges(null);
  const overview = useQuery("overview", () => postJson<BoardOverview>("/api/overview"), refresh);
  const [creating, setCreating] = useState(false);

  if (overview.state === "loading") {
    return <EmptyState className="flex-1">加载中…</EmptyState>;
  }
  if (overview.state === "error") {
    return <EmptyState className="flex-1">{overview.error.message}</EmptyState>;
  }

  const { workspace, workflows, runs } = overview.data;
  const canCreate = workflows.length > 0;

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">运行记录</h2>
            <p className="mt-0.5 text-sm text-slate-500">点击任意记录进入工作流详情。</p>
          </div>
          <button
            type="button"
            disabled={!canCreate}
            onClick={() => setCreating(true)}
            className="shrink-0 rounded bg-blue-600 px-4 py-1.5 text-sm text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:bg-slate-300"
            title={canCreate ? undefined : "当前没有可用的工作流"}
          >
            新建
          </button>
        </div>

        <WorkspacePanel workspace={workspace} />

        <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          <header className="flex items-center gap-2 border-b border-slate-200 px-4 py-2">
            <h3 className="text-sm font-medium text-slate-800">本工作区 run</h3>
            <span className="rounded bg-slate-100 px-1.5 text-xs text-slate-600">{runs.length}</span>
            <span className="ml-auto text-xs text-slate-400">engine 上报后自动刷新</span>
          </header>
          {runs.length === 0 ? (
            <p className="p-8 text-center text-sm text-slate-500">
              {canCreate
                ? "还没有运行记录。点击右上角「新建」，选择工作流并复制启动指令。"
                : "还没有运行记录。"}
            </p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {runs.map((run) => (
                <li key={run.run_id}>
                  <Link
                    to={`/runs/${run.run_id}`}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-slate-50 focus:bg-slate-50 focus:outline-none"
                  >
                    <Badge className={RUN_STATUS[run.status].badge}>
                      {RUN_STATUS[run.status].label}
                    </Badge>
                    <span className="min-w-0">
                      <span className="block truncate font-mono text-sm text-slate-900">
                        {run.run_id}
                      </span>
                      <span className="block truncate text-xs text-slate-500">
                        工作流 <span className="font-mono">{run.workflow_id}</span>
                      </span>
                    </span>
                    <span className="ml-auto shrink-0 text-right">
                      <span className="block text-xs text-slate-500">
                        当前节点{" "}
                        <span className="font-mono text-slate-700">{run.current_node}</span>
                      </span>
                      <span className="block text-xs text-slate-400">
                        {formatTime(run.created_at)}
                      </span>
                    </span>
                    <span className="shrink-0 text-slate-300">›</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {creating && (
        <NewRunDialog
          workflows={workflows}
          workspaceRoot={workspace.root}
          onClose={() => setCreating(false)}
        />
      )}
    </div>
  );
}
