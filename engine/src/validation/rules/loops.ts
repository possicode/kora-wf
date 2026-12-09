import { findNode, successorTargets } from "../../definition/graph.ts";
import { END, type Workflow } from "../../definition/schema.ts";
import {
  CheckStage,
  DiagnosticCode,
  DiagnosticResult,
  type WorkflowCheck,
  nodePath,
} from "../../definition/check.ts";

/**
 * 有回边且环上没有任何 max_visits 的强连通分量 = 可以无限自动循环去烧模型预算。
 * 只能给 warning：能否结束取决于节点在运行期选哪个分支，静态分析到这一步为止。
 */
export const boundedLoops: WorkflowCheck = {
  stage: CheckStage.SEMANTICS,
  run(workflow) {
    return cyclicComponents(workflow)
      .filter((component) => component.every((id) => findNode(workflow, id)?.max_visits === undefined))
      .map((component) => {
        const head = component[0] ?? "";
        return DiagnosticResult.warning(
          DiagnosticCode.UNBOUNDED_LOOP,
          `Cycle ${component.map((id) => `"${id}"`).join(" → ")} has no max_visits; ` +
            "it can loop without a bound until the agent chooses an exit branch",
          { node_id: head, path: nodePath(workflow.nodes.findIndex((node) => node.id === head)) },
        );
      });
  },
};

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
