import { z } from "zod";

/**
 * 工作流定义的结构契约。只取画图需要的字段，不做 engine 的图校验
 * （引用、可达性等），最终以 engine 为准。
 * `looseObject` 忽略 engine 新增的字段（如快照里的 inputs）。
 */

const paramSchema = z.looseObject({
  default: z.json().optional(),
  required: z.boolean().optional(),
  description: z.string().optional(),
});

/** params 可整体缺省（YAML 与快照都允许）。 */
const paramsSchema = z
  .record(z.string(), paramSchema)
  .nullish()
  .transform((value) => value ?? {});

const outputSchema = z.looseObject({
  path: z.string().min(1),
  type: z.enum(["file", "directory"]).default("file"),
  required: z.boolean().default(true),
});

const nodeSchema = z.looseObject({
  id: z.string().min(1),
  name: z.string().optional(),
  skill: z.string().min(1),
  next: z.string().optional(),
  branch: z.record(z.string(), z.string()).optional(),
  max_visits: z.number().optional(),
  outputs: z.record(z.string(), outputSchema).default({}),
});

export const workflowSchema = z.looseObject({
  id: z.string().min(1),
  description: z.string().optional(),
  params: paramsSchema,
  nodes: z.array(nodeSchema).min(1),
});

/** 列表只需要的字段：不校验 nodes，结构问题留到 engine start 时报告。 */
export const workflowSummarySchema = z.looseObject({
  id: z.string(),
  description: z.string().optional(),
  params: paramsSchema,
});
