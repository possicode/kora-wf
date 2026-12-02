import type { ReactNode } from "react";
import type { NodeState, RunDetail, Step, WorkflowNode } from "../api.ts";
import { NODE_STATUS, formatTime } from "../status.tsx";
import { CopyButton } from "./CopyButton.tsx";

interface Props {
  node: WorkflowNode;
  /** 当前展示的 run；没有 run 时只展示定义。 */
  run: RunDetail | undefined;
  onRetry: () => void;
  onClose: () => void;
}

/** 右侧节点详情：定义、产物、执行历史与重跑。只读。 */
export function NodePanel({ node, run, onRetry, onClose }: Props) {
  const state: NodeState | undefined = run?.nodes[node.id];
  const steps = (run?.steps ?? [])
    .filter((step) => step.node === node.id)
    .sort((a, b) => b.seq - a.seq);
  const status = NODE_STATUS[state?.status ?? "idle"];
  const canRetry = run !== undefined && (state?.visits ?? 0) > 0;

  return (
    <aside className="flex h-full w-96 shrink-0 flex-col border-l border-slate-200 bg-white">
      <header className="flex items-start justify-between gap-2 border-b border-slate-200 p-4">
        <div className="min-w-0">
          <h2 className="truncate text-base font-semibold text-slate-900">{node.name ?? node.id}</h2>
          <div className="mt-1 flex items-center gap-2 text-xs text-slate-500">
            <span className={`h-2 w-2 rounded-full ${status.dot}`} />
            {status.label}
            {state && state.visits > 0 && <span>· 执行 {state.visits} 次</span>}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="text-slate-400 hover:text-slate-700"
          aria-label="关闭"
        >
          ✕
        </button>
      </header>

      <div className="flex-1 space-y-5 overflow-y-auto p-4 text-sm">
        {state?.status === "waiting" && (
          <div className="rounded border border-amber-300 bg-amber-50 p-3 text-amber-900">
            <div className="font-medium">⚠ 等待回答</div>
            <p className="mt-1 whitespace-pre-wrap">{state.question}</p>
            <p className="mt-2 text-xs text-amber-700">请到 agent 会话中回答。</p>
          </div>
        )}
        {state?.status === "failed" && (
          <div className="rounded border border-red-300 bg-red-50 p-3 text-red-900">
            <div className="font-medium">失败原因</div>
            <p className="mt-1 whitespace-pre-wrap">{state.error}</p>
          </div>
        )}

        <Section title="定义">
          <Field label="id" value={node.id} mono />
          <Field label="skill" value={node.skill} mono />
          {node.branch ? (
            <Field
              label="分支"
              value={Object.entries(node.branch)
                .map(([key, target]) => `${key} → ${target === "$end" ? "结束" : target}`)
                .join("\n")}
              mono
            />
          ) : (
            <Field label="下一步" value={node.next ?? "结束"} mono />
          )}
          {node.max_visits !== undefined && <Field label="最多执行" value={`${node.max_visits} 次`} />}
        </Section>

        <Section title="产物">
          {Object.keys(node.outputs).length === 0 ? (
            <p className="text-slate-400">无</p>
          ) : (
            <ul className="space-y-2">
              {Object.entries(node.outputs).map(([name, spec]) => {
                const produced = state?.outputs[name];
                return (
                  <li key={name} className="rounded border border-slate-200 p-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-medium text-slate-800">{name}</span>
                      <Tag>{spec.type === "directory" ? "目录" : "文件"}</Tag>
                      <Tag>{spec.required ? "必需" : "可选"}</Tag>
                    </div>
                    {produced ? (
                      <PathLine path={produced.path} />
                    ) : (
                      run && <div className="mt-1 text-xs text-slate-400">未产出</div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Section>

        {run && (
          <Section title="执行历史">
            {steps.length === 0 ? (
              <p className="text-slate-400">尚未执行</p>
            ) : (
              <ol className="space-y-2">
                {steps.map((step) => (
                  <StepItem key={step.seq} step={step} />
                ))}
              </ol>
            )}
          </Section>
        )}
      </div>

      {run && (
        <footer className="border-t border-slate-200 p-4">
          <button
            type="button"
            disabled={!canRetry}
            onClick={onRetry}
            className="w-full rounded bg-slate-800 px-3 py-2 text-sm text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:bg-slate-300"
            title={canRetry ? undefined : "该节点在当前 run 中尚未执行，不能重跑"}
          >
            从此节点重跑
          </button>
        </footer>
      )}
    </aside>
  );
}

function StepItem({ step }: { step: Step }) {
  const status = NODE_STATUS[step.status];
  const superseded = step.superseded_by !== undefined;
  return (
    <li className={`rounded border border-slate-200 p-2 ${superseded ? "opacity-50" : ""}`}>
      <div className="flex items-center gap-2">
        <span className="font-mono text-xs text-slate-500">#{step.seq}</span>
        <span className={`h-2 w-2 rounded-full ${status.dot}`} />
        <span className="text-slate-800">{status.label}</span>
        {step.branch && <Tag>分支 {step.branch}</Tag>}
        {superseded && <Tag>已被 #{step.superseded_by} 重跑作废</Tag>}
      </div>
      <div className="mt-1 text-xs text-slate-500">
        {formatTime(step.started_at)}
        {step.finished_at && ` → ${formatTime(step.finished_at)}`}
      </div>
      {step.error && <p className="mt-1 whitespace-pre-wrap text-xs text-red-700">{step.error}</p>}
      {step.interactions.map((item, index) => (
        <div key={index} className="mt-1 rounded bg-slate-50 p-1.5 text-xs">
          <div className="text-slate-700">问：{item.question}</div>
          <div className="text-slate-500">答：{item.answer ?? "（未回答）"}</div>
        </div>
      ))}
      {Object.entries(step.outputs ?? {}).map(([name, record]) => (
        <div key={name} className="mt-1 text-xs">
          <span className="font-mono text-slate-700">{name}</span>
          <PathLine path={record.path} />
        </div>
      ))}
    </li>
  );
}

function PathLine({ path }: { path: string }) {
  return (
    <div className="mt-1 flex items-start gap-2">
      <code className="min-w-0 flex-1 break-all text-xs text-slate-600">{path}</code>
      <CopyButton text={path} />
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 text-xs font-semibold tracking-wide text-slate-500">{title}</h3>
      {children}
    </section>
  );
}

function Field({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex gap-3 py-0.5">
      <span className="w-16 shrink-0 text-slate-500">{label}</span>
      <span className={`whitespace-pre-wrap text-slate-800 ${mono ? "font-mono" : ""}`}>{value}</span>
    </div>
  );
}

function Tag({ children }: { children: ReactNode }) {
  return <span className="rounded bg-slate-100 px-1.5 text-xs text-slate-600">{children}</span>;
}
