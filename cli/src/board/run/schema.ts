import { z } from "zod";

/**
 * run.json 的结构。字段与 engine runStateSchema 对齐；
 * engine 修改结构时会提升版本号，board 必须同步修改 RUN_SCHEMA_VERSION。
 */
export const RUN_SCHEMA_VERSION = 3;

/** 同 engine/src/run/layout.ts：run id 同时用作目录名，规则收紧以防路径穿越。 */
const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9-]*$/;

export function isRunId(value: unknown): value is string {
  return typeof value === "string" && RUN_ID.test(value);
}

/** 请求体里的 run_id。 */
export const runIdSchema = z.string().regex(RUN_ID, `run_id must match ${RUN_ID.source}`);

const artifactSchema = z.object({
  path: z.string().min(1),
  type: z.enum(["file", "directory"]),
});

const interactionSchema = z.object({
  question: z.string(),
  answer: z.string().optional(),
});

const stepSchema = z.object({
  seq: z.number(),
  node: z.string().min(1),
  status: z.enum(["running", "waiting", "completed", "failed"]),
  started_at: z.string().min(1),
  finished_at: z.string().optional(),
  interactions: z.array(interactionSchema),
  outputs: z.record(z.string(), artifactSchema).optional(),
  branch: z.string().optional(),
  error: z.string().optional(),
  superseded_by: z.number().optional(),
});

export const runStateSchema = z.object({
  schema: z.literal(RUN_SCHEMA_VERSION),
  run_id: z.string().min(1),
  workflow_id: z.string().min(1),
  workspace_root: z.string().min(1),
  params: z.record(z.string(), z.json()),
  created_at: z.string().min(1),
  steps: z.array(stepSchema),
});

export type RunState = z.output<typeof runStateSchema>;
