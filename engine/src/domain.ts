import { z } from "zod";

/**
 * 引擎各层共用的基础类型：JSON 值、产物类型、节点与 run 的生命周期状态。
 * 本文件只依赖 zod，不引用工程内任何模块；workflow/、state/、protocol 都从这里取。
 */

// ─── JSON 值 ────────────────────────────────────────────────────────────────

/** 工作流参数和节点输入允许携带的 JSON 兼容值。 */
export const jsonValueSchema = z.json();
export type JsonValue = z.infer<typeof jsonValueSchema>;

/** 动态键由工作流作者定义，值仍受 JSON 类型约束。 */
export const jsonObjectSchema = z.record(z.string(), jsonValueSchema);
export type JsonObject = z.infer<typeof jsonObjectSchema>;

export function isJsonObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// ─── 产物 ───────────────────────────────────────────────────────────────────

/** 节点产物类型，工作流 YAML 声明、context.yaml 下发、run.json 记录共用。 */
export enum ArtifactType {
  FILE = "file",
  DIRECTORY = "directory",
}

// ─── 生命周期状态 ────────────────────────────────────────────────────────────

/** 节点生命周期状态，持久化在 run.json 中。 */
export enum NodeStatus {
  PENDING = "pending",
  RUNNING = "running",
  WAITING = "waiting",
  COMPLETED = "completed",
  FAILED = "failed",
  SKIPPED = "skipped",
}

/** run 级状态；COMPLETED / FAILED 为终态。 */
export enum RunStatus {
  RUNNING = "running",
  WAITING = "waiting",
  COMPLETED = "completed",
  FAILED = "failed",
}

/** 节点是否还没有定论（pending / running / waiting）。 */
export function isNodeUnfinished(status: NodeStatus): boolean {
  return (
    status === NodeStatus.PENDING || status === NodeStatus.RUNNING || status === NodeStatus.WAITING
  );
}
