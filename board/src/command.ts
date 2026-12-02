import type { JsonValue, ParamSpec } from "./api.ts";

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

/** 只为「必填」和「与默认值不同」的参数生成 `param:` 行，指令尽量短。 */
export function startCommand(
  workflowId: string,
  params: Record<string, ParamSpec>,
  values: Record<string, string>,
): string {
  const lines = ["/kora-wf", `workflow: ${workflowId}`];
  for (const [key, spec] of Object.entries(params)) {
    const value = values[key] ?? defaultText(spec);
    const hasDefault = Object.hasOwn(spec, "default");
    const changed = value !== defaultText(spec) && !(value === "" && !hasDefault);
    if (changed || (spec.required && value !== "")) lines.push(`param: ${key}=${value}`);
  }
  return lines.join("\n");
}

/** 必填但未填写的参数。 */
export function missingParams(
  params: Record<string, ParamSpec>,
  values: Record<string, string>,
): string[] {
  return Object.entries(params)
    .filter(([key, spec]) => spec.required && (values[key] ?? defaultText(spec)) === "")
    .map(([key]) => key);
}

/** 参数默认值在输入框中的文本：字符串原样，其他类型为 JSON，无默认值为空。 */
export function defaultText(spec: ParamSpec): string {
  if (!Object.hasOwn(spec, "default")) return "";
  const value = spec.default as JsonValue;
  return typeof value === "string" ? value : JSON.stringify(value);
}
