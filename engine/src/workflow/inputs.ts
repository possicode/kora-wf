/**
 * 解析模板所需的取值来源。只声明用到的字段，避免 workflow/ 反向依赖 state/；
 * run.json 的 RunState 结构上满足它，可直接传入。
 */
export interface InputSources {
  params: Record<string, unknown>;
  nodes: Record<string, { status: string; outputs: Record<string, { path: string }> }>;
}

/** 匹配 inputs 模板中的 ${nodes.<id>.outputs.<name>} 引用，捕获被依赖的节点 id。 */
const NODE_OUTPUT_REFERENCE = /\$\{\s*nodes\.([a-z][a-z0-9_-]*)\.outputs\.[a-z][a-z0-9_-]*\s*\}/g;

/**
 * 从 inputs 推导数据依赖：收集所有 ${nodes.<id>.outputs.<name>} 引用到的节点 id。
 * 数据依赖不再声明，这是加载期支配校验与运行时产物解析的唯一来源。
 */
export function dataDependencies(inputs: Record<string, unknown>): Set<string> {
  const dependencies = new Set<string>();
  const visit = (value: unknown): void => {
    if (typeof value === "string") {
      for (const match of value.matchAll(NODE_OUTPUT_REFERENCE)) {
        if (match[1]) dependencies.add(match[1]);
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
  return dependencies;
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

  const exact = value.match(/^\$\{(.+)\}$/);
  if (exact?.[1]) {
    return getTemplateValue(exact[1], sources);
  }

  return value.replace(/\$\{([^}]+)\}/g, (_match, expression: string) => {
    const resolved = getTemplateValue(expression, sources);
    if (resolved === null && expression.startsWith("nodes.")) {
      throw new Error(
        `Cannot embed output from a skipped node in a string: ${expression}`,
      );
    }
    return typeof resolved === "string" ? resolved : JSON.stringify(resolved);
  });
}

function getTemplateValue(
  expression: string,
  sources: InputSources,
): unknown {
  const segments = expression.split(".");
  if (segments[0] === "params" && segments[1]) {
    return getNested(sources.params, segments.slice(1), expression);
  }
  if (
    segments[0] === "nodes" &&
    segments[1] &&
    segments[2] === "outputs" &&
    segments[3]
  ) {
    const nodeId = segments[1];
    const outputName = segments[3];
    const node = sources.nodes[nodeId];
    const output = node?.outputs[outputName];
    if (!output) {
      if (node?.status === "skipped") return null;
      throw new Error(`Input references missing output: ${expression}`);
    }
    return output.path;
  }
  throw new Error(`Unknown workflow input expression: ${expression}`);
}

function getNested(value: unknown, segments: string[], expression: string): unknown {
  if (segments.length === 0) return value;
  let current = value;
  for (const segment of segments) {
    if (!current || typeof current !== "object" || !(segment in current)) {
      throw new Error(`Unknown workflow input expression: ${expression}`);
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}
