import { dominators, findNode } from "../../definition/graph.ts";
import type { Workflow, WorkflowNode } from "../../definition/schema.ts";
import { type TemplateReference, templateOccurrences } from "../../definition/templates.ts";
import {
  CheckStage,
  type Diagnostic,
  DiagnosticCode,
  DiagnosticResult,
  type WorkflowCheck,
  nodePath,
} from "../../definition/check.ts";

/**
 * inputs 中的模板引用：
 * - 参数：已声明；必需引用的参数必须 required 或有 default（保证运行时一定有值）。
 * - 产物：节点与产物已声明；必需引用不能指向自身、不能指向可选产物，
 *   且被引用节点必须支配消费节点（保证消费时一定已完成过）。
 * - 可选引用（末尾 `?`）只能作为整个输入值出现。
 */
export const validReferences: WorkflowCheck = {
  stage: CheckStage.SEMANTICS,
  run(workflow) {
    const diagnostics: Diagnostic[] = [];
    const dominatorsByNode = dominators(workflow);
    workflow.nodes.forEach((node, index) => {
      const nodeDominators = dominatorsByNode.get(node.id) ?? new Set<string>();
      for (const occurrence of templateOccurrences(node.inputs)) {
        const { reference } = occurrence;
        const path = [nodePath(index), "inputs", ...occurrence.path.map(String)].join(".");
        if (!reference) {
          diagnostics.push(
            DiagnosticResult.error(
              DiagnosticCode.UNKNOWN_EXPRESSION,
              `Node "${node.id}" input has unknown expression: \${${occurrence.raw}}`,
              { node_id: node.id, path },
            ),
          );
          continue;
        }
        if (reference.optional && !occurrence.whole) {
          diagnostics.push(
            DiagnosticResult.error(
              DiagnosticCode.OPTIONAL_REFERENCE_NOT_WHOLE,
              `Node "${node.id}" optional reference \${${reference.expression}} must be the whole input value`,
              { node_id: node.id, path },
            ),
          );
          continue;
        }
        const issue = checkReference(workflow, node, nodeDominators, reference);
        if (!issue) continue;
        diagnostics.push(DiagnosticResult.error(issue.code, issue.message, { node_id: node.id, path }));
      }
    });
    return diagnostics;
  },
};

function checkReference(
  workflow: Workflow,
  node: WorkflowNode,
  nodeDominators: ReadonlySet<string>,
  reference: TemplateReference,
): { code: DiagnosticCode; message: string } | undefined {
  const where = `Node "${node.id}" input \${${reference.expression}}`;
  switch (reference.kind) {
    case "param": {
      const spec = workflow.params[reference.name];
      if (!spec) {
        return {
          code: DiagnosticCode.UNKNOWN_PARAM,
          message: `${where} references unknown parameter "${reference.name}"`,
        };
      }
      if (!reference.optional && spec.required !== true && !Object.hasOwn(spec, "default")) {
        return {
          code: DiagnosticCode.PARAM_MAY_BE_ABSENT,
          message: `${where} references a parameter that may be absent; append "?"`,
        };
      }
      return undefined;
    }
    case "output": {
      const source = findNode(workflow, reference.node);
      if (!source) {
        return {
          code: DiagnosticCode.UNKNOWN_NODE,
          message: `${where} references unknown node "${reference.node}"`,
        };
      }
      const output = source.outputs[reference.output];
      if (!output) {
        return { code: DiagnosticCode.UNKNOWN_OUTPUT, message: `${where} references an undeclared output` };
      }
      if (reference.optional) return undefined;
      if (source.id === node.id) {
        return {
          code: DiagnosticCode.SELF_REFERENCE,
          message: `${where} references its own output; append "?" to read the previous run`,
        };
      }
      if (!output.required) {
        return {
          code: DiagnosticCode.OPTIONAL_OUTPUT_REFERENCE,
          message: `${where} references an optional output; append "?"`,
        };
      }
      if (!nodeDominators.has(source.id)) {
        return {
          code: DiagnosticCode.NOT_DOMINATING,
          message: `${where} references "${source.id}", which is not on every path to "${node.id}"; append "?"`,
        };
      }
      return undefined;
    }
  }
}
