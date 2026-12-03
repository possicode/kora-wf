import { useState } from "react";

/** 复制按钮；剪贴板不可用（非安全上下文等）时回退到 execCommand。 */
export function CopyButton({
  text,
  label = "复制",
  disabled = false,
  className = "",
}: {
  text: string;
  label?: string;
  disabled?: boolean;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const area = document.createElement("textarea");
      area.value = text;
      document.body.append(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => void copy()}
      className={`rounded border border-slate-300 px-2 py-0.5 text-xs text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
    >
      {copied ? "已复制" : label}
    </button>
  );
}

/** 单行路径 + 复制按钮。 */
export function PathLine({ path }: { path: string }) {
  return (
    <div className="mt-1 flex items-start gap-2">
      <code className="min-w-0 flex-1 break-all text-xs text-slate-600">{path}</code>
      <CopyButton text={path} />
    </div>
  );
}
