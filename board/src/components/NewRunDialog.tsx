import { useState } from "react";
import type { ParamSpec, WorkflowSummary } from "../api.ts";
import { defaultText, missingParams, startCommand } from "../command.ts";
import { CopyButton } from "./CopyButton.tsx";
import { Modal } from "./Modal.tsx";

interface Props {
  workflows: WorkflowSummary[];
  workspaceRoot: string;
  onClose: () => void;
}

function initialValues(params: Record<string, ParamSpec>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(params).map(([key, spec]) => [key, defaultText(spec)]),
  );
}

/** 新建运行：选工作流、填参数、复制启动指令；board 自身不执行引擎命令。 */
export function NewRunDialog({ workflows, workspaceRoot, onClose }: Props) {
  const [workflowId, setWorkflowId] = useState(workflows[0]?.id ?? "");
  const workflow = workflows.find((item) => item.id === workflowId) ?? workflows[0];
  const [values, setValues] = useState(() => initialValues(workflow?.params ?? {}));

  if (!workflow) return null;

  const selectWorkflow = (id: string) => {
    const next = workflows.find((item) => item.id === id);
    setWorkflowId(id);
    setValues(initialValues(next?.params ?? {}));
  };

  const command = startCommand(workflow.id, workflow.params, values);
  const missing = missingParams(workflow.params, values);
  const hasParams = Object.keys(workflow.params).length > 0;

  return (
    <Modal title="新建运行" onClose={onClose}>
      <div className="space-y-4">
        <label className="block">
          <span className="text-xs text-slate-500">选择工作流</span>
          <select
            value={workflow.id}
            onChange={(event) => selectWorkflow(event.target.value)}
            className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-sm focus:border-blue-500 focus:outline-none"
          >
            {workflows.map((item) => (
              <option key={item.id} value={item.id}>
                {item.id}
              </option>
            ))}
          </select>
          {workflow.description && (
            <span className="mt-1 block text-xs text-slate-500">{workflow.description}</span>
          )}
        </label>

        {hasParams && (
          <div className="space-y-3">
            {Object.entries(workflow.params).map(([key, spec]) => (
              <label key={key} className="block">
                <span className="flex items-center gap-1 font-mono text-slate-800">
                  {key}
                  {spec.required && <span className="text-red-500">*</span>}
                </span>
                {spec.description && (
                  <span className="block text-xs text-slate-500">{spec.description}</span>
                )}
                <input
                  type="text"
                  value={values[key] ?? ""}
                  onChange={(event) => setValues({ ...values, [key]: event.target.value })}
                  className="mt-1 w-full rounded border border-slate-300 px-2 py-1 font-mono text-sm focus:border-blue-500 focus:outline-none"
                />
              </label>
            ))}
          </div>
        )}

        <div>
          <div className="mb-1 flex items-center justify-between">
            <span className="text-xs text-slate-500">在以下工作目录的 agent 会话中粘贴：</span>
            <CopyButton text={command} label="复制指令" disabled={missing.length > 0} />
          </div>
          <code className="mb-2 block break-all text-xs text-slate-500">{workspaceRoot}</code>
          <pre className="rounded bg-slate-900 p-3 font-mono text-sm whitespace-pre-wrap text-slate-100">
            {command}
          </pre>
          {missing.length > 0 && (
            <p className="mt-1 text-xs text-red-600">请填写必填参数：{missing.join("、")}</p>
          )}
          <p className="mt-2 text-xs text-slate-500">
            创建成功后，engine 上报会自动把新记录加到列表里。
          </p>
        </div>
      </div>
    </Modal>
  );
}
