import type { Step } from "@possicode/kora-wf-board-contract";
import { formatTime } from "../format.ts";
import { NODE_STATUS } from "../status.ts";
import { Tag } from "../ui/badge.tsx";
import { PathLine } from "../ui/copy-button.tsx";

/**
 * 节点执行历史。StepStatus 是 NodeStatus 的子集，这里直接查 NODE_STATUS；
 * 名字说的是节点，配色与文案对 step 同样适用。
 */
export function StepHistory({ steps }: { steps: Step[] }) {
  if (steps.length === 0) return <p className="text-slate-400">尚未执行</p>;
  return (
    <ol className="space-y-2">
      {steps.map((step) => (
        <StepItem key={step.seq} step={step} />
      ))}
    </ol>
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
