import type { RunState } from "../types.js";

export function resolveInputs(
  inputs: Record<string, unknown>,
  state: RunState,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(inputs).map(([key, value]) => [
      key,
      resolveTemplate(value, state),
    ]),
  );
}

function resolveTemplate(
  value: unknown,
  state: RunState,
): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => resolveTemplate(item, state));
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        resolveTemplate(item, state),
      ]),
    );
  }
  if (typeof value !== "string") return value;

  const exact = value.match(/^\$\{(.+)\}$/);
  if (exact?.[1]) {
    return getTemplateValue(exact[1], state);
  }

  return value.replace(/\$\{([^}]+)\}/g, (_match, expression: string) => {
    const resolved = getTemplateValue(expression, state);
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
  state: RunState,
): unknown {
  const segments = expression.split(".");
  if (segments[0] === "params" && segments[1]) {
    return getNested(state.params, segments.slice(1), expression);
  }
  if (
    segments[0] === "nodes" &&
    segments[1] &&
    segments[2] === "outputs" &&
    segments[3]
  ) {
    const nodeId = segments[1];
    const outputName = segments[3];
    const node = state.nodes[nodeId];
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
