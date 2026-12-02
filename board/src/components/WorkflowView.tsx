import { useState } from "react";
import {
  type RunDetail,
  type RunSummary,
  type WorkflowDefinition,
  type WorkflowSummary,
  useJson,
} from "../api.ts";
import { RUN_STATUS, RunBadge, formatTime } from "../status.tsx";
import { CommandDialog, type CommandRequest } from "./CommandDialog.tsx";
import { FlowGraph } from "./FlowGraph.tsx";
import { NodePanel } from "./NodePanel.tsx";

interface Props {
  workflow: WorkflowSummary;
  /** URL 中指定的 run；不指定则跟随最新 run。 */
  runParam: string | undefined;
  workspaceRoot: string;
  /** run 变化信号，变化即重拉。 */
  refresh: number;
  /** 有多个工作流时才可返回选择页。 */
  onBack: (() => void) | undefined;
  onSelectRun: (runId: string | undefined) => void;
}

export function WorkflowView({
  workflow,
  runParam,
  workspaceRoot,
  refresh,
  onBack,
  onSelectRun,
}: Props) {
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const [dialog, setDialog] = useState<CommandRequest | null>(null);

  const definition = useJson<WorkflowDefinition>(
    { path: "/api/workflow", body: { id: workflow.id } },
    refresh,
  );
  const runs = useJson<RunSummary[]>(
    { path: "/api/runs", body: { workflow_id: workflow.id } },
    refresh,
  );
  const runList = runs.state === "ready" ? runs.data : [];
  const latestRunId = runList[0]?.run_id;
  const runId = runParam ?? latestRunId;
  const run = useJson<RunDetail>(
    runId ? { path: "/api/run", body: { run_id: runId } } : null,
    refresh,
  );
  const runDetail = run.state === "ready" ? run.data : undefined;

  // 有 run 时按 run 的工作流快照画图；没有 run 时按当前定义画图
  let graph: WorkflowDefinition | undefined;
  let message: string | null = null;
  if (runs.state === "loading") {
    message = "加载中…";
  } else if (runId) {
    if (run.state === "ready") graph = run.data.workflow;
    else if (run.state === "error") message = run.error.message;
    else message = "加载中…";
  } else if (definition.state === "ready") {
    graph = definition.data;
  } else if (definition.state === "error") {
    message = definition.error.message;
  } else {
    message = "加载中…";
  }

  const node = graph?.nodes.find((item) => item.id === selectedNode);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 bg-white px-4 py-2">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="text-sm text-slate-500 hover:text-slate-800"
          >
            ← 工作流
          </button>
        )}
        <span className="font-mono font-semibold text-slate-900">{workflow.id}</span>
        {workflow.description && (
          <span className="hidden truncate text-sm text-slate-500 md:inline">
            {workflow.description}
          </span>
        )}

        <div className="ml-auto flex items-center gap-2">
          {runList.length > 0 && (
            <>
              <span className="text-sm text-slate-500">run</span>
              <select
                value={runId ?? ""}
                onChange={(event) =>
                  onSelectRun(event.target.value === latestRunId ? undefined : event.target.value)
                }
                className="max-w-80 rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs"
              >
                {runList.map((item, index) => (
                  <option key={item.run_id} value={item.run_id}>
                    {`${item.run_id}（${RUN_STATUS[item.status].label} · ${formatTime(item.created_at)}${
                      index === 0 ? " · 最新" : ""
                    }）`}
                  </option>
                ))}
              </select>
              {runDetail && <RunBadge status={runDetail.status} />}
            </>
          )}
          <button
            type="button"
            onClick={() =>
              setDialog({ kind: "start", workflowId: workflow.id, params: workflow.params })
            }
            className="rounded bg-blue-600 px-3 py-1 text-sm text-white hover:bg-blue-500"
          >
            启动
          </button>
          {runDetail?.status === "active" && (
            <button
              type="button"
              onClick={() => setDialog({ kind: "continue", runId: runDetail.run_id })}
              className="rounded border border-slate-300 px-3 py-1 text-sm text-slate-700 hover:bg-slate-100"
            >
              继续
            </button>
          )}
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        <main className="relative min-w-0 flex-1 bg-slate-50">
          {graph ? (
            <FlowGraph
              workflow={graph}
              states={runDetail?.nodes}
              selected={selectedNode}
              onSelect={setSelectedNode}
            />
          ) : (
            <div className="flex h-full items-center justify-center p-8 text-sm text-slate-500">
              {message}
            </div>
          )}
          {graph && !runId && (
            <div className="absolute top-3 left-3 rounded bg-white/90 px-2 py-1 text-xs text-slate-500 shadow-sm">
              尚无 run，点击「启动」复制启动指令
            </div>
          )}
        </main>
        {node && (
          <NodePanel
            key={node.id}
            node={node}
            run={runDetail}
            onClose={() => setSelectedNode(null)}
            onRetry={() =>
              runDetail && setDialog({ kind: "retry", runId: runDetail.run_id, nodeId: node.id })
            }
          />
        )}
      </div>

      {dialog && (
        <CommandDialog
          request={dialog}
          workspaceRoot={workspaceRoot}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}
