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

export function resolveInputs(
  inputs: Record<string, unknown>,
  sources: InputSources,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(inputs).map(([key, value]) => [
      key,
      resolveTemplate(value, sources),
    ]),
  );
}

function resolveTemplate(
  value: unknown,
  sources: InputSources,
): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => resolveTemplate(item, sources));
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        resolveTemplate(item, sources),
      ]),
    );
  }
  if (typeof value !== "string") return value;

  const exact = EXACT_TEMPLATE.exec(value);
  if (exact) {
    return referenceValue(parseTemplateExpression(exact[1] ?? ""), sources);
  }

  return value.replace(TEMPLATE, (_match, expression: string) => {
    const reference = parseTemplateExpression(expression);
    const resolved = referenceValue(reference, sources);
    if (resolved === null && reference.kind === "output") {
      throw new Error(
        `Cannot embed output from a skipped node in a string: ${reference.expression}`,
      );
    }
    return typeof resolved === "string" ? resolved : JSON.stringify(resolved);
  });
}

function referenceValue(reference: TemplateReference, sources: InputSources): unknown {
  if (reference.kind === "param") {
    return getNested(sources.params, [reference.name, ...reference.path], reference.expression);
  }

  const node = sources.nodes[reference.node];
  const output = node?.outputs[reference.output];
  if (!output) {
    if (node?.status === "skipped") return null;
    throw new Error(`Input references missing output: ${reference.expression}`);
  }
  return output.path;
}

function getNested(value: unknown, segments: string[], expression: string): unknown {
  let current = value;
  for (const segment of segments) {
    if (!current || typeof current !== "object" || !Object.hasOwn(current, segment)) {
      throw new Error(`Unknown workflow input expression: ${expression}`);
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}
