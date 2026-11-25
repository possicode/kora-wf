import { z } from "zod";

/**
 * Workflow YAML 的结构定义。这是工作流作者面对的契约：
 * 节点、出边（next / branch）、输入模板和产物声明都在这里定义。
 */

const NODE_ID = /^[a-z][a-z0-9_-]*$/;
const BRANCH_KEY = /^[a-z][a-z0-9_-]*$/;

/** 节点产物声明：定义产物相对输出目录的路径和类型；所有声明的产物都必须存在。 */
export const outputSpecSchema = z.object({
  path: z.string().min(1),
  type: z.enum(["file", "directory"]).default("file"),
});

/** 工作流参数声明：default 与 required 二选一，description 仅用于外部发现。 */
export const paramSpecSchema = z
  .object({
    default: z.unknown().optional(),
    required: z.boolean().optional(),
    description: z.string().optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (Object.hasOwn(value, "default") && value.required === true) {
      context.addIssue({
        code: "custom",
        message: "Parameter cannot declare both default and required",
      });
    }
  });

/** XOR 分支出边：分支键映射到该分支的入口节点，运行时择一执行，至少两条。 */
const branchMapSchema = z
  .record(z.string().regex(BRANCH_KEY), z.string().regex(NODE_ID))
  .refine((value) => Object.keys(value).length >= 2, {
    message: "Node branch must declare at least two targets",
  });

/**
 * Workflow YAML 中的节点定义。出边用互斥的 next（单继）或 branch（XOR 分叉）声明，
 * 都不写即终点节点；数据依赖不再声明，由 inputs 的 ${nodes.*} 引用自动推导。
 */
export const nodeDefinitionSchema = z
  .strictObject({
    id: z.string().regex(NODE_ID),
    name: z.string().optional(),
    skill: z.string().regex(/^[a-z][a-z0-9-]*$/),
    next: z.string().regex(NODE_ID).optional(),
    branch: branchMapSchema.optional(),
    inputs: z.record(z.string(), z.unknown()).default({}),
    outputs: z.record(z.string(), outputSpecSchema),
  })
  .superRefine((node, context) => {
    if (node.next !== undefined && node.branch !== undefined) {
      context.addIssue({
        code: "custom",
        message: `Node "${node.id}" must declare at most one of next / branch`,
      });
    }
  });

/** Workflow YAML 的根结构；params 声明工作流级参数契约。 */
export const workflowSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9-]*$/),
  description: z.string().optional(),
  params: z.record(z.string(), paramSpecSchema).default({}),
  nodes: z.array(nodeDefinitionSchema).min(1),
});

/** 完整的 Workflow YAML 文档。 */
export type Workflow = z.infer<typeof workflowSchema>;
/** Workflow 中单个节点及其 I/O 声明。 */
export type WorkflowNode = z.infer<typeof nodeDefinitionSchema>;
/** 单个节点产物的路径和类型配置。 */
export type OutputSpec = z.infer<typeof outputSpecSchema>;
/** 单个工作流参数的声明。 */
export type ParamSpec = z.infer<typeof paramSpecSchema>;

/** 工作流选择列表中的轻量摘要，包含可供 start 使用和覆盖的参数定义。 */
export interface WorkflowSummary {
  id: string;
  description?: string;
  params: Record<string, ParamSpec>;
}
