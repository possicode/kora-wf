import type { JsonValue, ParamSpec } from "@possicode/kora-wf-board-contract";

/**
 * `/kora-wf` 指令文本，语法见仓库根目录 AGENTS.md 与 kora-wf SKILL.md。
 * board 只生成指令，由用户粘贴到 agent 会话执行。
 */

export function continueCommand(runId: string): string {
  return ["/kora-wf", `run_id: ${runId}`].join("\n");
}

export function retryCommand(runId: string, nodeId: string): string {
  return ["/kora-wf", `run_id: ${runId}`, `retry: ${nodeId}`].join("\n");
}

/** 参数默认值在输入框中的文本：字符串原样，其他类型为 JSON，无默认值为空。 */
export function defaultText(spec: ParamSpec): string {
  if (!Object.hasOwn(spec, "default")) return "";
  const value = spec.default as JsonValue;
  return typeof value === "string" ? value : JSON.stringify(value);
}

/** 各参数的初始输入值（默认值与输入框文本是同一个概念的两半）。 */
export function defaultValues(params: Record<string, ParamSpec>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(params).map(([key, spec]) => [key, defaultText(spec)]),
  );
}

/** 必填但未填写的参数。 */
export function missingParams(
  params: Record<string, ParamSpec>,
  values: Record<string, string>,
): string[] {
  return Object.entries(params)
    .filter(([key, spec]) => spec.required === true && (values[key] ?? defaultText(spec)) === "")
    .map(([key]) => key);
}

/** 只为「必填」和「与默认值不同」的参数生成 `param:` 行，指令尽量短。 */
export function startCommand(
  workflowId: string,
  title: string,
  params: Record<string, ParamSpec>,
  values: Record<string, string>,
): string {
  const lines = ["/kora-wf", `workflow: ${workflowId}`, `title: ${title.trim()}`];
  for (const [key, spec] of Object.entries(params)) {
    const value = values[key] ?? defaultText(spec);
    if (shouldEmit(spec, value)) lines.push(`param: ${key}=${value}`);
  }
  return lines.join("\n");
}

/**
 * engine 禁止 default 与 required: true 同时出现，三种情况互斥：
 * 必填（填了才生成）、可选无默认（填了才生成）、有默认（与默认值不同才生成）。
 * 第三条保留现有边界：把有默认值的参数清空仍生成 `param: key=`（显式置空）。
 */
function shouldEmit(spec: ParamSpec, value: string): boolean {
  if (spec.required === true) return value !== "";
  if (!Object.hasOwn(spec, "default")) return value !== "";
  return value !== defaultText(spec);
}
