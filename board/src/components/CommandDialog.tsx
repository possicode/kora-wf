import { useEffect, useState } from "react";
import type { ParamSpec } from "../api.ts";
import { continueCommand, defaultText, missingParams, retryCommand, startCommand } from "../command.ts";
import { CopyButton } from "./CopyButton.tsx";

export type CommandRequest =
  | { kind: "start"; workflowId: string; params: Record<string, ParamSpec> }
  | { kind: "continue"; runId: string }
  | { kind: "retry"; runId: string; nodeId: string };

interface Props {
  request: CommandRequest;
  workspaceRoot: string;
  onClose: () => void;
}

const TITLES = { start: "启动工作流", continue: "继续 run", retry: "从节点重跑" } as const;

/** 生成 `/kora-wf` 指令供用户复制到 agent 会话；board 自身不执行任何引擎命令。 */
export function CommandDialog({ request, workspaceRoot, onClose }: Props) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    request.kind === "start"
      ? Object.fromEntries(
          Object.entries(request.params).map(([key, spec]) => [key, defaultText(spec)]),
        )
      : {},
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  let command: string;
  let hint: string | null = null;
  let missing: string[] = [];
  switch (request.kind) {
    case "start":
      command = startCommand(request.workflowId, request.params, values);
      missing = missingParams(request.params, values);
      break;
    case "continue":
      command = continueCommand(request.runId);
      hint = "若 agent 会话已中断，用此指令接续。";
      break;
    case "retry":
      command = retryCommand(request.runId, request.nodeId);
      hint = "将作废该节点最近一次执行及之后的所有步骤；若 agent 正在执行该 run，其后续提交会失效。";
      break;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-lg bg-white shadow-xl"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
      >
        <header className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
          <h2 className="font-semibold text-slate-900">{TITLES[request.kind]}</h2>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700"
            aria-label="关闭"
          >
            ✕
          </button>
        </header>

        <div className="space-y-4 px-5 py-4 text-sm">
          {request.kind === "start" && Object.keys(request.params).length > 0 && (
            <div className="space-y-3">
              {Object.entries(request.params).map(([key, spec]) => (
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

          {hint && <p className="rounded bg-amber-50 p-2 text-amber-800">{hint}</p>}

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
          </div>
        </div>
      </div>
    </div>
  );
}
