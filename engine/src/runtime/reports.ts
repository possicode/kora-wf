import {
  type NodeReport,
  type RunState,
  type WorkflowNode,
  nodeReportStatuses,
} from "../types.js";
import type { AdvanceOptions } from "./contracts.js";

/** 校验上报内容，以及分支节点必须选择且只能选择一个已声明 route。 */
export function parseReport(
  options: AdvanceOptions,
  node: WorkflowNode,
): NodeReport {
  if (!(nodeReportStatuses as readonly string[]).includes(options.status)) {
    throw new Error(
      `Invalid report status "${options.status}"; use one of ${nodeReportStatuses.join(", ")}`,
    );
  }

  if (options.status === "completed") {
    const route = options.route?.trim();
    const routes = node.routes ?? {};
    if (node.routes) {
      if (!route) {
        throw new Error(
          `Node "${node.id}" must report a route; use one of ${Object.keys(routes).join(", ")}`,
        );
      }
      if (!Object.hasOwn(routes, route)) {
        throw new Error(
          `Unknown route "${route}" for node "${node.id}"; use one of ${Object.keys(routes).join(", ")}`,
        );
      }
      return { status: "completed", route };
    }
    if (route) {
      throw new Error(`Node "${node.id}" does not declare routes`);
    }
    return { status: "completed" };
  }

  if (options.route !== undefined) {
    throw new Error(
      `Node "${node.id}" cannot report a route with status "${options.status}"`,
    );
  }

  if (options.status === "waiting") {
    const question = options.question?.trim() ?? "";
    if (question === "") {
      throw new Error(`Node "${node.id}" cannot report "waiting" without a question`);
    }
    return { status: "waiting", question };
  }

  const error = options.error ?? "";
  if (error.trim() === "") {
    throw new Error(`Node "${node.id}" cannot report "failed" without an error`);
  }
  return { status: "failed", error };
}

/**
 * 上报只对调用方拿到的那一次节点和 revision 有效：防止过期会话把答案写到已经推进的节点上，
 * 或写到同一节点更早的等待轮次里。
 */
export function guardAgainstStaleReport(
  state: RunState,
  nodeId: string,
  options: AdvanceOptions,
): void {
  if (!options.node) {
    throw new Error(
      `Missing --node for run "${state.run_id}"; current node is "${nodeId}"`,
    );
  }
  if (options.node !== nodeId) {
    throw new Error(
      `Stale report for run "${state.run_id}": current node is "${nodeId}", got "${options.node}"`,
    );
  }
  if (options.revision === undefined) {
    throw new Error(
      `Missing --revision for run "${state.run_id}"; current revision is ${state.revision}`,
    );
  }
  if (options.revision !== state.revision) {
    throw new Error(
      `Stale report for run "${state.run_id}": current revision is ${state.revision}, got ${options.revision}`,
    );
  }
}
