import { useState } from "react";
import { Link, useParams } from "react-router";
import { postJson } from "../api.ts";
import type { RunDetail } from "@possicode/kora-wf-board-contract";
import { FlowGraph } from "../flow/flow-graph.tsx";
import { useQuery } from "../hooks/use-query.ts";
import { useRunChanges } from "../hooks/use-run-changes.ts";
import { EmptyState } from "../ui/empty-state.tsx";
import { CommandDialog, type CommandRequest } from "./command-dialog.tsx";
import { NodePanel } from "./node-panel.tsx";
import { RunToolbar } from "./run-toolbar.tsx";

/** run 详情：按 run 快照画图并叠加节点状态；run_id 只展示，不可切换。 */
export function RunDetailPage() {
  const { runId = "" } = useParams();
  const refresh = useRunChanges(runId);
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const [dialog, setDialog] = useState<CommandRequest | null>(null);

  const run = useQuery(`run:${runId}`, () => postJson<RunDetail>("/api/run", { run_id: runId }), refresh);
  const detail = run.state === "ready" ? run.data : undefined;
  const node = detail?.workflow.nodes.find((item) => item.id === selectedNode);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <RunToolbar
        runId={runId}
        detail={detail}
        loading={run.state === "loading"}
        onContinue={() => setDialog({ kind: "continue", runId })}
      />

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
            <EmptyState className="h-full">
              <p>{run.error.message}</p>
              <Link to="/" className="text-blue-600 hover:underline">
                返回运行记录
              </Link>
            </EmptyState>
          ) : (
            <EmptyState className="h-full">加载中…</EmptyState>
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
