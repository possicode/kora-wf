import type { WorkflowNode } from "../definition/schema.ts";
import { type TemplateReference, substituteTemplates } from "../definition/templates.ts";
import type { ArtifactRecord } from "../protocol/context.ts";
import { type JsonObject, type JsonValue, isJsonObject } from "../protocol/json.ts";
import { latestCompleted } from "../run/query.ts";
import type { RunState } from "../run/schema.ts";

/**
 * 按有效时间线解析节点 inputs：参数取 run 参数，产物取被引用节点最近一次完成的产物路径。
 * 纯函数；被引用产物是否仍在磁盘上由调用方用 artifacts 复核。
 */

/** 解析中引用到的已记录产物，供派发前复核。 */
export interface ReferencedArtifact {
  expression: string;
  node: string;
  record: ArtifactRecord;
}

export interface InputResolution {
  inputs: JsonObject;
  artifacts: ReferencedArtifact[];
  /** 必需引用无法解析的问题；非空时节点不能派发。 */
  issues: string[];
}

export function resolveInputs(node: WorkflowNode, state: RunState): InputResolution {
  const artifacts: ReferencedArtifact[] = [];
  const issues: string[] = [];

  const resolve = (reference: TemplateReference): JsonValue => {
    const value = lookup(reference, state, artifacts);
    if (value !== undefined) return value;
    if (!reference.optional) issues.push(`Input \${${reference.expression}} has no value`);
    return null;
  };

  const inputs = substituteTemplates(node.inputs, resolve);
  return { inputs: isJsonObject(inputs) ? inputs : {}, artifacts, issues };
}

function lookup(
  reference: TemplateReference,
  state: RunState,
  artifacts: ReferencedArtifact[],
): JsonValue | undefined {
  switch (reference.kind) {
    case "param":
      return getNested(state.params, [reference.name, ...reference.path]);
    case "output": {
      const record = latestCompleted(state, reference.node)?.outputs?.[reference.output];
      if (!record) return undefined;
      artifacts.push({ expression: reference.expression, node: reference.node, record });
      return record.path;
    }
  }
}

function getNested(value: JsonObject, segments: readonly string[]): JsonValue | undefined {
  let current: JsonValue | undefined = value;
  for (const segment of segments) {
    if (Array.isArray(current)) {
      current = /^(0|[1-9]\d*)$/.test(segment) ? current[Number(segment)] : undefined;
    } else if (isJsonObject(current) && Object.hasOwn(current, segment)) {
      current = current[segment];
    } else {
      return undefined;
    }
  }
  return current;
}
