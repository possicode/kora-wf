import path from "node:path";
import { z } from "zod";
import { jsonObjectSchema } from "../workflow/values.js";

/**
 * run.json 的结构定义：一次 run 的全部持久化状态。
 * 只有 `run/transitions.ts` 会修改这些字段，其他模块只读。
 */

/** run.json 中已收集产物的绝对路径和类型，用于断点续跑和下游输入解析。 */
export const artifactStateSchema = z.object({
  path: z.string().refine((value) => path.isAbsolute(value), "Artifact path must be absolute"),
  type: z.enum(["file", "directory"]),
});

/** Engine 持久化在 run.json 中的节点生命周期状态。 */
export const nodeStatuses = [
  "pending",
  "running",
  "waiting",
  "completed",
  "failed",
  "skipped",
] as const;

/** run 级状态；completed / failed 为终态。 */
export const runStatuses = ["running", "waiting", "completed", "failed"] as const;

/** run.json 中单个节点的持久化状态，包括执行轮次、时间、产物、等待问题和错误。 */
export const nodeRunStateSchema = z.object({
  status: z.enum(nodeStatuses),
  attempt: z.number().int().nonnegative().default(0),
  started_at: z.iso.datetime().optional(),
  finished_at: z.iso.datetime().optional(),
  outputs: z.record(z.string(), artifactStateSchema),
  question: z.string().optional(),
  error: z.string().optional(),
  branch: z.string().optional(),
});

/** run.json 的完整运行状态，用于恢复调度、校验产物和拒绝过期汇报。 */
export const runStateSchema = z.object({
  run_id: z.string(),
  workflow_id: z.string(),
  workflow_version: z.string(),
  params: jsonObjectSchema,
  status: z.enum(runStatuses),
  revision: z.number().int().nonnegative(),
  current_node_id: z.string().optional(),
  nodes: z.record(z.string(), nodeRunStateSchema),
});

/** run.json 中记录的一个已收集产物。 */
export type ArtifactState = z.infer<typeof artifactStateSchema>;
/** 节点产物映射：键名由工作流定义，值为已记录的产物。 */
export type ArtifactOutputs = Record<string, ArtifactState>;
/** 节点生命周期状态。 */
export type NodeStatus = (typeof nodeStatuses)[number];
/** run.json 中单个节点的运行状态。 */
export type NodeRunState = z.infer<typeof nodeRunStateSchema>;
/** run.json 中整条工作流运行实例的状态。 */
export type RunState = z.infer<typeof runStateSchema>;

/** run 是否已到终态（completed / failed）。 */
export function isRunFinished(state: RunState): boolean {
  return state.status === "completed" || state.status === "failed";
}

/** 节点是否还没有定论（pending / running / waiting）。 */
export function isNodeUnfinished(status: NodeStatus): boolean {
  return status === "pending" || status === "running" || status === "waiting";
}

/** 读取单个节点的运行状态；节点不存在说明 run.json 与工作流不一致。 */
export function nodeState(state: RunState, nodeId: string): NodeRunState {
  const value = state.nodes[nodeId];
  if (!value) throw new Error(`Run state has no node: ${nodeId}`);
  return value;
}
