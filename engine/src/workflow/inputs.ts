import { IDENTIFIER_SOURCE } from "./schema.js";

/**
 * 解析模板所需的取值来源。只声明用到的字段，避免 workflow/ 反向依赖 state/；
 * run.json 的 RunState 结构上满足它，可直接传入。
 */
export interface InputSources {
  params: Record<string, unknown>;
  nodes: Record<string, { status: string; outputs: Record<string, { path: string }> }>;
}

/**
 * inputs 模板里的一处 `${...}` 引用。加载期校验与运行时解析共用同一个解析器，
 * 保证「能加载」与「能解析」的判定完全一致。
 */
export type TemplateReference =
  | { kind: "param"; expression: string; name: string; path: string[] }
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

  throw new Error(`Unknown workflow input expression: ${raw}`);
}

/**
 * 收集 inputs（含嵌套数组 / 对象）中出现的全部模板引用。
 * 数据依赖不再声明，`output` 类引用就是加载期支配校验与运行时产物解析的唯一来源。
 */
export function templateReferences(inputs: Record<string, unknown>): TemplateReference[] {
  const references: TemplateReference[] = [];
  const visit = (value: unknown): void => {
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
    if (value && typeof value === "object") {
      for (const item of Object.values(value)) visit(item);
    }
  };
  visit(inputs);
  return references;
}

/** 输入解析结果：已解析的值，以及无法解析的引用问题，不抛异常。 */
export interface InputResolution {
  /** 已解析的输入；存在 issues 时该对象不完整，调用方不应继续使用。 */
  inputs: Record<string, unknown>;
  /** 面向 agent 的问题描述；为空表示全部引用都解析成功。 */
  issues: string[];
}

export function resolveInputs(
  inputs: Record<string, unknown>,
  sources: InputSources,
): InputResolution {
  const issues: string[] = [];
  const resolved = Object.fromEntries(
    Object.entries(inputs).map(([key, value]) => [
      key,
      resolveTemplate(value, sources, issues),
    ]),
  );
  return { inputs: resolved, issues };
}

function resolveTemplate(
  value: unknown,
  sources: InputSources,
  issues: string[],
): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => resolveTemplate(item, sources, issues));
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        resolveTemplate(item, sources, issues),
      ]),
    );
  }
  if (typeof value !== "string") return value;

  const exact = EXACT_TEMPLATE.exec(value);
  if (exact) {
    const resolved = resolveExpression(exact[1] ?? "", sources, issues);
    // 整串引用允许解析为 null，表示该产物来自被跳过的分支。
    return resolved.kind === "value" ? resolved.value : null;
  }

  return value.replace(TEMPLATE, (_match, expression: string) => {
    const resolved = resolveExpression(expression, sources, issues);
    if (resolved.kind === "skipped") {
      issues.push(
        `Cannot embed output from a skipped node in a string: ${expression.trim()}`,
      );
      return "";
    }
    if (resolved.kind === "error") return "";
    return typeof resolved.value === "string"
      ? resolved.value
      : JSON.stringify(resolved.value);
  });
}

type ResolvedExpression =
  | { kind: "value"; value: unknown }
  | { kind: "skipped" }
  | { kind: "error" };

/** 解析单个 `${...}` 表达式；无法解析时把原因写进 issues 并返回 error。 */
function resolveExpression(
  raw: string,
  sources: InputSources,
  issues: string[],
): ResolvedExpression {
  let reference: TemplateReference;
  try {
    reference = parseTemplateExpression(raw);
  } catch (error) {
    issues.push(errorMessage(error));
    return { kind: "error" };
  }

  if (reference.kind === "param") {
    const value = getNested(sources.params, [reference.name, ...reference.path]);
    if (value === undefined) {
      issues.push(`Unknown workflow input expression: ${reference.expression}`);
      return { kind: "error" };
    }
    return { kind: "value", value };
  }

  const node = sources.nodes[reference.node];
  const output = node?.outputs[reference.output];
  if (output) return { kind: "value", value: output.path };
  if (node?.status === "skipped") return { kind: "skipped" };

  issues.push(`Input references missing output: ${reference.expression}`);
  return { kind: "error" };
}

function getNested(value: unknown, segments: string[]): unknown {
  let current = value;
  for (const segment of segments) {
    if (!current || typeof current !== "object" || !Object.hasOwn(current, segment)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
