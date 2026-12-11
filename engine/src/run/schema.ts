import path from "node:path";
import { z } from "zod";
import { ArtifactType } from "../protocol/context.ts";
import { jsonObjectSchema } from "../protocol/json.ts";

/**
 * run.json 的结构：一次 run 的只追加时间线。
 * 当前节点、run 状态、ticket 都由时间线派生（见 query.ts），不落盘。
 */

export const RUN_SCHEMA_VERSION = 4;

export enum StepStatus {
  RUNNING = "running",
  WAITING = "waiting",
  COMPLETED = "completed",
  FAILED = "failed",
}

/** 派生的 run 状态。 */
export enum RunStatus {
  ACTIVE = "active",
  SUCCEEDED = "succeeded",
  FAILED = "failed",
}

const artifactRecordSchema = z.object({
  path: z.string().refine((value) => path.isAbsolute(value), "Artifact path must be absolute"),
  type: z.enum(ArtifactType),
});

const interactionSchema = z.object({
  question: z.string(),
  answer: z.string().optional(),
});

/**
 * run.json 的时间格式：本地时区的 ISO 8601（带偏移量），和 formatTimestamp 配套。
 * offset: true 同时接受历史文件里的 UTC（Z）写法，`new Date()` 两种都能解析。
 */
const timestampSchema = z.iso.datetime({ offset: true });

export function formatTimestamp(now: Date): string {
  const pad = (value: number, width = 2) => String(value).padStart(width, "0");
  const offset = -now.getTimezoneOffset();
  return (
    `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}` +
    `T${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}` +
    `.${pad(now.getMilliseconds(), 3)}` +
    `${offset >= 0 ? "+" : "-"}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`
  );
}

/** 节点的一次执行。 */
export const stepSchema = z.object({
  /** 从 1 连续递增。 */
  seq: z.number().int().positive(),
  node: z.string(),
  status: z.enum(StepStatus),
  started_at: timestampSchema,
  /** completed / failed 时记录。 */
  finished_at: timestampSchema.optional(),
  interactions: z.array(interactionSchema),
  /** 每次上报时记录磁盘上已存在的合格产物；只有 completed 的产物可被下游引用。 */
  outputs: z.record(z.string(), artifactRecordSchema).optional(),
  /** 分支节点 completed 时选中的分支键。 */
  branch: z.string().optional(),
  /** failed 时的原因。 */
  error: z.string().optional(),
  /** 被重试回退作废时，发起回退的 step 序号。 */
  superseded_by: z.number().int().positive().optional(),
});

export const runStateSchema = z.object({
  schema: z.literal(RUN_SCHEMA_VERSION),
  run_id: z.string(),
  title: z.string(),
  workflow_id: z.string(),
  workspace_root: z.string(),
  params: jsonObjectSchema,
  created_at: timestampSchema,
  steps: z.array(stepSchema),
});

export type Step = z.output<typeof stepSchema>;
export type RunState = z.output<typeof runStateSchema>;
export type StepOutputs = NonNullable<Step["outputs"]>;
