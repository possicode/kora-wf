import { type JsonObject, type JsonValue, NodeStatus, isJsonObject } from "../domain.js";
import { IDENTIFIER_SOURCE } from "./schema.js";

/**
 * 解析模板所需的取值来源。只声明用到的字段，避免 workflow/ 反向依赖 state/；
 * run.json 的 RunState 结构上满足它，可直接传入。
 */
export interface InputSources {
  params: JsonObject;
  nodes: Record<string, { status: string; outputs: Record<string, { path: string }> }>;
}

/**
 * inputs 模板里的一处 `${...}` 引用。加载期校验与运行时解析共用同一个解析器，
 * 保证「能加载」与「能解析」的判定完全一致。
 */
export type TemplateReference =
  | { kind: "param"; expression: string; name: string; path: readonly string[] }
  | { kind: "output"; expression: string; node: string; output: string };

/** 字符串中的全部模板占位符；表达式内不允许出现 `}`。 */
const TEMPLATE = /\$\{([^}]*)\}/g;
/** 整个字符串恰好是一个占位符时按原值类型解析（参数可为对象、数字等）。 */
const EXACT_TEMPLATE = /^\$\{([^}]*)\}$/;
const PARAM_EXPRESSION = /^params((?:\.[^.\s]+)+)$/;
const OUTPUT_EXPRESSION = new RegExp(
  `^nodes\\.(${IDENTIFIER_SOURCE})\\.outputs\\.(${IDENTIFIER_SOURCE})$`,
);

/** 解析一个模板表达式（`${` 与 `}` 之间的内容，首尾空白忽略）；不认识的写法直接报错。 */
export function parseTemplateExpression(raw: string): TemplateReference {
  const reference = tryParseTemplateExpression(raw);
  if (reference) return reference;
  throw new Error(`Unknown workflow input expression: ${raw}`);
}

function tryParseTemplateExpression(raw: string): TemplateReference | undefined {
  const expression = raw.trim();

  const output = OUTPUT_EXPRESSION.exec(expression);
  if (output?.[1] && output[2]) {
    return { kind: "output", expression, node: output[1], output: output[2] };
  }

  const param = PARAM_EXPRESSION.exec(expression);
  if (param?.[1]) {
    const [name, ...rest] = param[1].slice(1).split(".");
    if (name) return { kind: "param", expression, name, path: rest };
  }

  return undefined;
}

/**
 * 收集 inputs（含嵌套数组 / 对象）中出现的全部模板引用。
 * 数据依赖不再声明，`output` 类引用就是加载期支配校验与运行时产物解析的唯一来源。
 */
export function templateReferences(inputs: JsonObject): TemplateReference[] {
  const references: TemplateReference[] = [];
  const visit = (value: JsonValue): void => {
    if (typeof value === "string") {
      for (const match of value.matchAll(TEMPLATE)) {
        references.push(parseTemplateExpression(match[1] ?? ""));
      }
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (isJsonObject(value)) {
      for (const item of Object.values(value)) visit(item);
    }
  };
  visit(inputs);
  return references;
}

/** 输入解析结果：成功时才有完整输入，失败时只暴露问题。 */
export type InputResolution =
  | { ok: true; inputs: JsonObject }
  | { ok: false; issues: string[] };

export function resolveInputs(
  inputs: JsonObject,
  sources: InputSources,
): InputResolution {
  const issues: string[] = [];
  const resolved: JsonObject = {};
  for (const [key, value] of Object.entries(inputs)) {
    resolved[key] = resolveTemplate(value, sources, issues);
  }
  return issues.length > 0 ? { ok: false, issues } : { ok: true, inputs: resolved };
}

function resolveTemplate(
  value: JsonValue,
  sources: InputSources,
  issues: string[],
): JsonValue {
  if (Array.isArray(value)) {
    return value.map((item) => resolveTemplate(item, sources, issues));
  }
  if (isJsonObject(value)) {
    const resolved: JsonObject = {};
    for (const [key, item] of Object.entries(value)) {
      resolved[key] = resolveTemplate(item, sources, issues);
    }
    return resolved;
  }
  if (typeof value !== "string") return value;

  const exact = EXACT_TEMPLATE.exec(value);
  if (exact) {
    const resolved = resolveExpression(exact[1] ?? "", sources);
    switch (resolved.status) {
      case ResolutionStatus.VALUE:
        return resolved.value;
      case ResolutionStatus.SKIPPED:
        // 整串引用允许解析为 null，表示该产物来自被跳过的分支。
        return null;
      case ResolutionStatus.INVALID:
        issues.push(resolved.issue);
        return null;
    }
  }

  return value.replace(TEMPLATE, (_match, expression: string) => {
    const resolved = resolveExpression(expression, sources);
    switch (resolved.status) {
      case ResolutionStatus.VALUE:
        return formatEmbeddedValue(resolved.value);
      case ResolutionStatus.SKIPPED:
        issues.push(`Cannot embed output from a skipped node in a string: ${resolved.expression}`);
        return "";
      case ResolutionStatus.INVALID:
        issues.push(resolved.issue);
        return "";
    }
  });
}

/** 单个输入表达式的解析结果。 */
enum ResolutionStatus {
  VALUE = "value",
  SKIPPED = "skipped",
  INVALID = "invalid",
}

type ResolvedExpression =
  | { status: ResolutionStatus.VALUE; value: JsonValue }
  | { status: ResolutionStatus.SKIPPED; expression: string }
  | { status: ResolutionStatus.INVALID; issue: string };

/** 解析单个表达式；调用方根据 status 决定把它变成值、null 或一条 issue。 */
function resolveExpression(
  raw: string,
  sources: InputSources,
): ResolvedExpression {
  const reference = tryParseTemplateExpression(raw);
  if (!reference) {
    return { status: ResolutionStatus.INVALID, issue: `Unknown workflow input expression: ${raw}` };
  }

  switch (reference.kind) {
    case "param": {
      const value = getNested(sources.params, [reference.name, ...reference.path]);
      return value === undefined
        ? {
            status: ResolutionStatus.INVALID,
            issue: `Unknown workflow input expression: ${reference.expression}`,
          }
        : { status: ResolutionStatus.VALUE, value };
    }
    case "output":
      return resolveOutputReference(reference, sources);
  }
}

/** 产物引用按优先级回退：已记录产物 → 节点被跳过 → 引用失效。 */
function resolveOutputReference(
  reference: Extract<TemplateReference, { kind: "output" }>,
  sources: InputSources,
): ResolvedExpression {
  const node = sources.nodes[reference.node];
  const output = node?.outputs[reference.output];
  if (output) return { status: ResolutionStatus.VALUE, value: output.path };
  if (node?.status === NodeStatus.SKIPPED) {
    return { status: ResolutionStatus.SKIPPED, expression: reference.expression };
  }

  return {
    status: ResolutionStatus.INVALID,
    issue: `Input references missing output: ${reference.expression}`,
  };
}

function getNested(
  value: JsonObject,
  segments: readonly string[],
): JsonValue | undefined {
  let current: JsonValue | undefined = value;
  for (const segment of segments) {
    if (Array.isArray(current)) {
      if (!/^(0|[1-9]\d*)$/.test(segment)) return undefined;
      current = current[Number(segment)];
      continue;
    }
    if (!isJsonObject(current) || !Object.hasOwn(current, segment)) {
      return undefined;
    }
    current = current[segment];
  }
  return current;
}

function formatEmbeddedValue(value: JsonValue): string {
  if (typeof value === "string") return value;
  if (value === null) return "null";
  if (typeof value !== "object") return String(value);
  return JSON.stringify(value);
}
