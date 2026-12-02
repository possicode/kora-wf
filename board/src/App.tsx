import { type ReactNode, useEffect } from "react";
import { type WorkflowSummary, type WorkspaceInfo, useJson, useRunChanges } from "./api.ts";
import { WorkflowPicker } from "./components/WorkflowPicker.tsx";
import { WorkflowView } from "./components/WorkflowView.tsx";
import { useSelection } from "./selection.ts";

export function App() {
  const refresh = useRunChanges();
  const workspace = useJson<WorkspaceInfo>({ path: "/api/workspace" }, refresh);
  const workflows = useJson<WorkflowSummary[]>({ path: "/api/workflows" }, refresh);
  const [selection, setSelection] = useSelection();

  const list = workflows.state === "ready" ? workflows.data : undefined;
  const only = list?.length === 1 ? list[0] : undefined;

  // 只有一个工作流时跳过选择页
  useEffect(() => {
    if (only && !selection.workflow) setSelection({ workflow: only.id }, true);
  }, [only, selection.workflow, setSelection]);

  const root = workspace.state === "ready" ? workspace.data.root : "";
  const current = selection.workflow
    ? list?.find((workflow) => workflow.id === selection.workflow)
    : undefined;

  let content;
  if (workflows.state === "loading") {
    content = <Centered>加载中…</Centered>;
  } else if (workflows.state === "error") {
    content = <Centered>{workflows.error.message}</Centered>;
  } else if (workflows.data.length === 0) {
    content = (
      <Centered>
        <p className="text-slate-700">没有可用的工作流</p>
        {workspace.state === "ready" && workspace.data.workflow_dir === null ? (
          <p className="mt-2">
            当前工作目录和用户目录都未安装 kora-wf 技能，先运行 <code>kora-wf install</code>。
          </p>
        ) : (
          workspace.state === "ready" && (
            <p className="mt-2">
              工作流目录 <code>{workspace.data.workflow_dir}</code> 中没有可解析的工作流。
            </p>
          )
        )}
      </Centered>
    );
  } else if (selection.workflow && !current) {
    content = (
      <Centered>
        <p>工作流「{selection.workflow}」不存在。</p>
        <button
          type="button"
          className="mt-3 text-blue-600 hover:underline"
          onClick={() => setSelection({})}
        >
          返回工作流列表
        </button>
      </Centered>
    );
  } else if (current) {
    content = (
      <WorkflowView
        key={current.id}
        workflow={current}
        runParam={selection.run}
        workspaceRoot={root}
        refresh={refresh}
        onBack={workflows.data.length > 1 ? () => setSelection({}) : undefined}
        onSelectRun={(run) =>
          setSelection(run ? { workflow: current.id, run } : { workflow: current.id })
        }
      />
    );
  } else {
    content = (
      <WorkflowPicker
        workflows={workflows.data}
        onSelect={(id) => setSelection({ workflow: id })}
      />
    );
  }

  return (
    <div className="flex h-full flex-col bg-slate-50 text-slate-800">
      <header className="flex items-center gap-3 border-b border-slate-200 bg-white px-4 py-2">
        <h1 className="font-semibold">kora-wf board</h1>
        {root && <code className="truncate text-xs text-slate-500">{root}</code>}
      </header>
      {content}
    </div>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center p-8 text-center text-sm text-slate-500">
      {children}
    </div>
  );
}
