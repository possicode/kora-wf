import path from "node:path";
import { z } from "zod";
import { ArtifactType } from "../protocol/context.ts";
import { jsonObjectSchema, jsonValueSchema } from "../protocol/json.ts";

/**
 * Workflow YAML 的结构契约。只做结构与字段级校验；图与引用的校验在 validate.ts。
 */

/** 节点 id、分支键、产物名共用的标识符；模板 `${nodes.<id>.outputs.<name>}` 依赖它。 */
export const IDENTIFIER_SOURCE = "[a-z][a-z0-9_-]*";
const IDENTIFIER = new RegExp(`^${IDENTIFIER_SOURCE}$`);

/** 工作流 id，与文件名一致。 */
export const WORKFLOW_NAME = /^[a-z][a-z0-9-]*$/;

/** 外部技能名：沿用通用 skill 目录名，不要求 kw- 前缀，只保证可安全拼进技能目录。 */
export const EXTERNAL_SKILL_NAME = /^[a-z][a-z0-9_-]*$/;

/** 分支的保留目标：选择该分支即结束 run。 */
export const END = "$end";

// ─── 产物 ───────────────────────────────────────────────────────────────────

/** 统一分隔符、折叠 `.` / `..`、去掉末尾斜杠，便于比较产物路径。 */
function normalizeOutputPath(value: string): string {
  const normalized = path.posix.normalize(value.replaceAll("\\", "/"));
  return normalized.length > 1 ? normalized.replace(/\/+$/, "") : normalized;
}

/** 产物路径必须是节点输出目录内的相对路径。 */
const outputPathSchema = z
  .string()
  .min(1)
  .superRefine((value, context) => {
    const normalized = normalizeOutputPath(value);
    if (path.posix.isAbsolute(normalized) || path.win32.isAbsolute(value)) {
      context.addIssue({ code: "custom", message: `Output path must be relative: ${value}` });
    } else if (normalized === "." || normalized === ".." || normalized.startsWith("../")) {
      context.addIssue({
        code: "custom",
        message: `Output path must stay inside the node output directory: ${value}`,
      });
    }
  });

export const outputSpecSchema = z.strictObject({
  path: outputPathSchema,
  type: z.enum(ArtifactType).default(ArtifactType.FILE),
  required: z.boolean().default(true),
});

/**
 * 同一节点内产物路径不能重复，也不能互相嵌套。
 * 按大小写敏感比较：`A.md` 与 `a.md` 是两个不同路径，写法一致性由工作流作者保证。
 */
function checkDistinctOutputPaths(
  nodeId: string,
  outputs: Record<string, { path: string }>,
  context: z.RefinementCtx,
): void {
  const seen: Array<{ name: string; normalized: string }> = [];
  for (const [name, spec] of Object.entries(outputs)) {
    const normalized = normalizeOutputPath(spec.path);
    const clash = seen.find(
      (other) =>
        other.normalized === normalized ||
        normalized.startsWith(`${other.normalized}/`) ||
        other.normalized.startsWith(`${normalized}/`),
    );
    if (clash) {
      context.addIssue({
        code: "custom",
        message: `Node "${nodeId}" outputs "${clash.name}" and "${name}" have overlapping paths`,
      });
    }
    seen.push({ name, normalized });
  }
}

// ─── 参数 ───────────────────────────────────────────────────────────────────

/** 工作流参数：default 与 required: true 互斥。 */
export const paramSpecSchema = z
  .strictObject({
    default: jsonValueSchema.optional(),
    required: z.boolean().optional(),
    description: z.string().optional(),
  })
  .superRefine((value, context) => {
    if (Object.hasOwn(value, "default") && value.required === true) {
      context.addIssue({
        code: "custom",
        message: "Parameter cannot declare both default and required",
      });
    }
  });

// ─── 节点 ───────────────────────────────────────────────────────────────────

const externalSkillNameSchema = z
  .string()
  .regex(EXTERNAL_SKILL_NAME, `External skill name must match ${EXTERNAL_SKILL_NAME.source}`);

const nodeIdSchema = z.string().regex(IDENTIFIER, `Node id must match ^${IDENTIFIER_SOURCE}$`);

/** 分支键 → 目标节点或 $end，至少两项。 */
const branchSchema = z
  .record(z.string().regex(IDENTIFIER), z.union([z.literal(END), nodeIdSchema]))
  .refine((value) => Object.keys(value).length >= 2, {
    message: "Node branch must declare at least two targets",
  });

/** 节点定义。next 与 branch 互斥，都不写即终点；第一个节点是入口。 */
export const nodeSchema = z
  .strictObject({
    id: nodeIdSchema,
    name: z.string().optional(),
    /** 执行者名称，对 engine 不透明。 */
    skill: z.string().min(1),
    /** 节点适配技能依赖的外部技能；保留原文，不要求节点技能命名与文档契约。 */
    skill_dependencies: z.array(externalSkillNameSchema).default([]),
    next: z
      .string()
      .regex(IDENTIFIER, "next must be a node id; omit next to end the run")
      .optional(),
    branch: branchSchema.optional(),
    /** 有效时间线上最多执行几次；只限制自动调度，用户 retry 不受限。 */
    max_visits: z.number().int().positive().optional(),
    inputs: jsonObjectSchema.default({}),
    outputs: z.record(z.string().regex(IDENTIFIER), outputSpecSchema).default({}),
  })
  .superRefine((node, context) => {
    if (node.next !== undefined && node.branch !== undefined) {
      context.addIssue({
        code: "custom",
        message: `Node "${node.id}" must declare at most one of next / branch`,
      });
    }
    checkDistinctOutputPaths(node.id, node.outputs, context);
    const seenExternalSkills = new Set<string>();
    for (const name of node.skill_dependencies) {
      if (name === node.skill) {
        context.addIssue({
          code: "custom",
          path: ["skill_dependencies"],
          message: `Node "${node.id}" cannot use its own skill "${name}" as an external skill`,
        });
      }
      if (seenExternalSkills.has(name)) {
        context.addIssue({
          code: "custom",
          path: ["skill_dependencies"],
          message: `Node "${node.id}" declares duplicate external skill "${name}"`,
        });
      }
      seenExternalSkills.add(name);
    }
  });

// ─── 工作流 ─────────────────────────────────────────────────────────────────

export const workflowSchema = z.strictObject({
  id: z.string().regex(WORKFLOW_NAME),
  description: z.string().optional(),
  params: z.record(z.string(), paramSpecSchema).default({}),
  nodes: z.array(nodeSchema).min(1),
});

/** 工作流清单只解析根上的摘要字段，不校验节点。 */
export const workflowSummarySchema = z.object({
  id: workflowSchema.shape.id,
  description: workflowSchema.shape.description,
  params: workflowSchema.shape.params,
});

export type Workflow = z.output<typeof workflowSchema>;
export type WorkflowNode = z.output<typeof nodeSchema>;
export type ParamSpec = z.output<typeof paramSpecSchema>;
