import { type ReactNode, useState } from "react";
import { Link, useParams } from "react-router";
import { type RunDetail, useJson } from "../api.ts";
import { RunBadge } from "../status.tsx";
import { CommandDialog, type CommandRequest } from "./CommandDialog.tsx";
import { CopyButton } from "./CopyButton.tsx";
import { FlowGraph } from "./FlowGraph.tsx";
import { NodePanel } from "./NodePanel.tsx";

interface Props {
  /** run 变化信号，变化即重拉。 */
  refresh: number;
}

/** run 详情：按 run 快照画图并叠加节点状态；run_id 只展示，不可切换。 */
export function RunDetailView({ refresh }: Props) {
  const { runId = "" } = useParams();
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const [dialog, setDialog] = useState<CommandRequest | null>(null);

  const run = useJson<RunDetail>({ path: "/api/run", body: { run_id: runId } }, refresh);
  const detail = run.state === "ready" ? run.data : undefined;
  const node = detail?.workflow.nodes.find((item) => item.id === selectedNode);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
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
        ) : run.state === "loading" ? (
          <span className="text-sm text-slate-400">加载中…</span>
        ) : null}

        <div className="ml-auto flex items-center gap-2">
          <span className="text-xs text-slate-400">run</span>
          <code className="font-mono text-xs text-slate-700">{runId}</code>
          <CopyButton text={runId} />
          {detail && <RunBadge status={detail.status} />}
          {detail?.status === "active" && (
            <button
              type="button"
              onClick={() => setDialog({ kind: "continue", runId: detail.run_id })}
              className="rounded border border-slate-300 px-3 py-1 text-sm text-slate-700 hover:bg-slate-100"
            >
              继续
            </button>
          )}
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        <main className="relative min-w-0 flex-1 bg-slate-50">
          {detail ? (
            <FlowGraph
              workflow={detail.workflow}
              states={detail.nodes}
              selected={selectedNode}
              onSelect={setSelectedNode}
            />
          ) : run.state === "error" ? (
            <Centered>
              <p>{run.error.message}</p>
              <Link to="/" className="text-blue-600 hover:underline">
                返回运行记录
              </Link>
            </Centered>
          ) : (
            <Centered>加载中…</Centered>
          )}
        </main>

        {node && detail && (
          <NodePanel
            key={node.id}
            node={node}
            run={detail}
            onClose={() => setSelectedNode(null)}
            onRetry={() => setDialog({ kind: "retry", runId: detail.run_id, nodeId: node.id })}
          />
        )}
      </div>

      {dialog && detail && (
        <CommandDialog
          request={dialog}
          workspaceRoot={detail.workspace_root}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center text-sm text-slate-500">
      {children}
    </div>
  );
}
