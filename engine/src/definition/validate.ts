import { END, type Workflow, type WorkflowNode } from "./schema.ts";
import {
  dominators,
  findNode,
  nodesReachingEnd,
  reachableFromEntry,
  successorTargets,
} from "./graph.ts";
import { type TemplateReference, templateOccurrences } from "./templates.ts";

/**
 * 加载期校验（schema 之后）：一次收集全部问题，不在第一处失败就返回。
 *
 * 1. 节点 id 唯一，出边目标存在；
 * 2. 所有节点从入口可达；
 * 3. 所有节点都能到达终点，排除只能空转的环；
 * 4. 每处模板引用合法（见 checkReference）；
 * 5. 环上所有节点都没有 max_visits 时给出 warning（可能无界循环）；
 * 6. 宿主注入 skillExists 时，每个节点的 skill 都存在。
 *
 * 分三层，上一层有 error 时不再往下：图有缺口时后续检查只会连带报出噪音。
 * 多个分支键指向同一目标只给 warning，不阻断。
 */

export type DiagnosticSeverity = "error" | "warning";

export interface Diagnostic {
  code: string;
  severity: DiagnosticSeverity;
  /** 出问题的节点 id；工作流级问题没有。 */
  node_id?: string;
  /** 字段级位置，如 `nodes[2].inputs.solution`。 */
  path?: string;
  message: string;
}

export interface ValidateOptions {
  /** 宿主提供的执行者存在性检查；与 start 共用同一个回调。 */
  skillExists?: (skill: string) => boolean;
}

/** 返回全部诊断；含 error 即不可运行，只有 warning 时仍可运行。 */
export function checkWorkflow(workflow: Workflow, options: ValidateOptions = {}): Diagnostic[] {
  const diagnostics = [...checkUniqueIds(workflow), ...checkEdgeTargets(workflow), ...checkBranches(workflow)];
  if (hasError(diagnostics)) return diagnostics;

  diagnostics.push(...checkReachable(workflow), ...checkCanEnd(workflow));
  if (hasError(diagnostics)) return diagnostics;

  diagnostics.push(
    ...checkReferences(workflow),
    ...checkUnboundedLoops(workflow),
    ...checkSkills(workflow, options),
  );
  return diagnostics;
}

export function hasError(diagnostics: readonly Diagnostic[]): boolean {
  return diagnostics.some((diagnostic) => diagnostic.severity === "error");
}

function error(code: string, message: string, extra: Partial<Diagnostic> = {}): Diagnostic {
  return { code, severity: "error", message, ...extra };
}

function warning(code: string, message: string, extra: Partial<Diagnostic> = {}): Diagnostic {
  return { code, severity: "warning", message, ...extra };
}

function checkUniqueIds(workflow: Workflow): Diagnostic[] {
  const seen = new Set<string>();
  const diagnostics: Diagnostic[] = [];
  workflow.nodes.forEach((node, index) => {
    if (!seen.has(node.id)) {
      seen.add(node.id);
      return;
    }
    diagnostics.push(
      error("duplicate_node_id", `Duplicate node id: ${node.id}`, {
        node_id: node.id,
        path: `nodes[${index}].id`,
      }),
    );
  });
  return diagnostics;
}

function checkEdgeTargets(workflow: Workflow): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  workflow.nodes.forEach((node, index) => {
    for (const target of successorTargets(node)) {
      if (target === END || findNode(workflow, target)) continue;
      diagnostics.push(
        error("unknown_target", `Node "${node.id}" points to unknown node "${target}"`, {
          node_id: node.id,
          path: `${nodePath(index)}.${edgeField(node)}`,
        }),
      );
    }
  });
  return diagnostics;
}

/** 多个分支键指向同一目标：图上看不出区别，结果全由 agent 的选择决定，编排时容易误以为是两条路。 */
function checkBranches(workflow: Workflow): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  workflow.nodes.forEach((node, index) => {
    if (!node.branch) return;
    const targets = Object.values(node.branch);
    if (new Set(targets).size === targets.length) return;
    diagnostics.push(
      warning(
        "duplicate_branch_target",
        `Node "${node.id}" branches to the same target through more than one key; ` +
          "the result is decided by the agent's choice, not by the graph",
        { node_id: node.id, path: `${nodePath(index)}.branch` },
      ),
    );
  });
  return diagnostics;
}

function checkReachable(workflow: Workflow): Diagnostic[] {
  const reached = reachableFromEntry(workflow);
  return workflow.nodes
    .map((node, index) => ({ node, index }))
    .filter(({ node }) => !reached.has(node.id))
    .map(({ node, index }) =>
      error("unreachable_node", `Node is unreachable from the entry node: "${node.id}"`, {
        node_id: node.id,
        path: nodePath(index),
      }),
    );
}

function checkCanEnd(workflow: Workflow): Diagnostic[] {
  const reaching = nodesReachingEnd(workflow);
  return workflow.nodes
    .map((node, index) => ({ node, index }))
    .filter(({ node }) => !reaching.has(node.id))
    .map(({ node, index }) =>
      error("unreachable_end", `Node can never reach the end of the workflow: "${node.id}"`, {
        node_id: node.id,
        path: nodePath(index),
      }),
    );
}

function checkReferences(workflow: Workflow): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const dominatorsByNode = dominators(workflow);
  workflow.nodes.forEach((node, index) => {
    const nodeDominators = dominatorsByNode.get(node.id) ?? new Set<string>();
    for (const occurrence of templateOccurrences(node.inputs)) {
      const { reference } = occurrence;
      const path = inputPath(index, occurrence.path);
      if (!reference) {
        diagnostics.push(
          error("unknown_expression", `Node "${node.id}" input has unknown expression: \${${occurrence.raw}}`, {
            node_id: node.id,
            path,
          }),
        );
        continue;
      }
      if (reference.optional && !occurrence.whole) {
        diagnostics.push(
          error(
            "optional_reference_not_whole",
            `Node "${node.id}" optional reference \${${reference.expression}} must be the whole input value`,
            { node_id: node.id, path },
          ),
        );
        continue;
      }
      const issue = checkReference(workflow, node, nodeDominators, reference);
      if (issue) diagnostics.push(error(issue.code, issue.message, { node_id: node.id, path }));
    }
  });
  return diagnostics;
}

/**
 * - 参数：已声明；必需引用的参数必须 required 或有 default（保证运行时一定有值）。
 * - 产物：节点与产物已声明；必需引用不能指向自身、不能指向可选产物，
 *   且被引用节点必须支配消费节点（保证消费时一定已完成过）。
 */
function checkReference(
  workflow: Workflow,
  node: WorkflowNode,
  nodeDominators: ReadonlySet<string>,
  reference: TemplateReference,
): { code: string; message: string } | undefined {
  const where = `Node "${node.id}" input \${${reference.expression}}`;
  switch (reference.kind) {
    case "param": {
      const spec = workflow.params[reference.name];
      if (!spec) {
        return { code: "unknown_param", message: `${where} references unknown parameter "${reference.name}"` };
      }
      if (!reference.optional && spec.required !== true && !Object.hasOwn(spec, "default")) {
        return {
          code: "param_may_be_absent",
          message: `${where} references a parameter that may be absent; append "?"`,
        };
      }
      return undefined;
    }
    case "output": {
      const source = findNode(workflow, reference.node);
      if (!source) {
        return {
          code: "unknown_node",
          message: `${where} references unknown node "${reference.node}"`,
        };
      }
      const output = source.outputs[reference.output];
      if (!output) {
        return {
          code: "unknown_output",
          message: `${where} references an undeclared output`,
        };
      }
      if (reference.optional) return undefined;
      if (source.id === node.id) {
        return {
          code: "self_reference",
          message: `${where} references its own output; append "?" to read the previous run`,
        };
      }
      if (!output.required) {
        return {
          code: "optional_output_reference",
          message: `${where} references an optional output; append "?"`,
        };
      }
      if (!nodeDominators.has(source.id)) {
        return {
          code: "not_dominating",
          message: `${where} references "${source.id}", which is not on every path to "${node.id}"; append "?"`,
        };
      }
      return undefined;
    }
  }
}

/**
 * 有回边且环上没有任何 max_visits 的强连通分量 = 可以无限自动循环去烧模型预算。
 * 只能给 warning：能否结束取决于节点在运行期选哪个分支，静态分析到这一步为止。
 */
function checkUnboundedLoops(workflow: Workflow): Diagnostic[] {
  return cyclicComponents(workflow)
    .filter((component) => component.every((id) => findNode(workflow, id)?.max_visits === undefined))
    .map((component) => {
      const head = component[0] ?? "";
      return warning(
        "unbounded_loop",
        `Cycle ${component.map((id) => `"${id}"`).join(" → ")} has no max_visits; ` +
          "it can loop without a bound until the agent chooses an exit branch",
        { node_id: head, path: nodePath(workflow.nodes.findIndex((node) => node.id === head)) },
      );
    });
}

/** 自引用或互相可达的节点组（Tarjan，强连通分量大小为 1 时需自环才算环）。 */
function cyclicComponents(workflow: Workflow): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const components: string[][] = [];
  let counter = 0;

  const connect = (id: string): void => {
    index.set(id, counter);
    low.set(id, counter);
    counter += 1;
    stack.push(id);
    onStack.add(id);

    const node = findNode(workflow, id);
    for (const target of node ? successorTargets(node) : []) {
      if (target === END || !findNode(workflow, target)) continue;
      if (!index.has(target)) {
        connect(target);
        low.set(id, Math.min(low.get(id) ?? 0, low.get(target) ?? 0));
      } else if (onStack.has(target)) {
        low.set(id, Math.min(low.get(id) ?? 0, index.get(target) ?? 0));
      }
    }

    if (low.get(id) !== index.get(id)) return;
    const component: string[] = [];
    let member: string | undefined;
    do {
      member = stack.pop();
      if (member === undefined) break;
      onStack.delete(member);
      component.push(member);
    } while (member !== id);
    components.push(component.reverse());
  };

  for (const node of workflow.nodes) if (!index.has(node.id)) connect(node.id);
  return components.filter((component) => component.length > 1 || hasSelfLoop(workflow, component[0]));
}

function hasSelfLoop(workflow: Workflow, id: string | undefined): boolean {
  const node = id === undefined ? undefined : findNode(workflow, id);
  return node !== undefined && successorTargets(node).includes(node.id);
}

function checkSkills(workflow: Workflow, options: ValidateOptions): Diagnostic[] {
  if (!options.skillExists) return [];
  return workflow.nodes
    .map((node, index) => ({ node, index }))
    .filter(({ node }) => !options.skillExists?.(node.skill))
    .map(({ node, index }) =>
      error("missing_skill", `Node "${node.id}" references missing skill "${node.skill}"`, {
        node_id: node.id,
        path: `${nodePath(index)}.skill`,
      }),
    );
}

function nodePath(index: number): string {
  return `nodes[${index}]`;
}

function edgeField(node: WorkflowNode): string {
  return node.next !== undefined ? "next" : "branch";
}

function inputPath(index: number, segments: ReadonlyArray<string | number>): string {
  return [nodePath(index), "inputs", ...segments.map(String)].join(".");
}
