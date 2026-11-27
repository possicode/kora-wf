import { ArtifactType } from "../protocol.js";
import path from "node:path";
import { z } from "zod";
import { jsonObjectSchema, jsonValueSchema } from "./values.js";

/**
 * Workflow YAML 的结构定义。这是工作流作者面对的契约：
 * 节点、出边（next / branch）、输入模板和产物声明都在这里定义。
 */

/** 节点 id、分支键、产物名共用的标识符规则；输入模板 `${nodes.<id>.outputs.<name>}` 依赖它。 */
export const IDENTIFIER_SOURCE = "[a-z][a-z0-9_-]*";
const IDENTIFIER = new RegExp(`^${IDENTIFIER_SOURCE}$`);
const NODE_ID = IDENTIFIER;
const BRANCH_KEY = IDENTIFIER;
const OUTPUT_NAME = IDENTIFIER;

/** 统一成 POSIX 分隔符、折叠 `.` / `..`、去掉末尾斜杠，便于比较产物路径。 */
function normalizeOutputPath(value: string): string {
  const normalized = path.posix.normalize(value.replaceAll("\\", "/"));
  return normalized.length > 1 ? normalized.replace(/\/+$/, "") : normalized;
}

/** 产物路径必须是节点输出目录内的相对路径：不能为空、绝对路径或通过 `..` 越界。 */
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

/** 节点产物声明：定义产物相对输出目录的路径和类型；所有声明的产物都必须存在。 */
export const outputSpecSchema = z.strictObject({
  path: outputPathSchema,
  type: z.enum(ArtifactType).default(ArtifactType.FILE),
});

/** 同一节点内产物路径不能重复，也不能互相嵌套（否则一个产物会覆盖或包含另一个）。 */
function assertDistinctOutputPaths(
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

/** 工作流参数声明：default 与 required 二选一，description 仅用于外部发现。 */
export const paramSpecSchema = z
  .object({
    default: jsonValueSchema.optional(),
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
    inputs: jsonObjectSchema.default({}),
    outputs: z.record(z.string().regex(OUTPUT_NAME), outputSpecSchema),
  })
  .superRefine((node, context) => {
    if (node.next !== undefined && node.branch !== undefined) {
      context.addIssue({
        code: "custom",
        message: `Node "${node.id}" must declare at most one of next / branch`,
      });
    }
    assertDistinctOutputPaths(node.id, node.outputs, context);
  });

/** Workflow YAML 的根结构；params 声明工作流级参数契约。 */
export const workflowSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9-]*$/),
  description: z.string().optional(),
  params: z.record(z.string(), paramSpecSchema).default({}),
  nodes: z.array(nodeDefinitionSchema).min(1),
});

/** 工作流清单只解析根上的 id / description / params，不校验节点，避免为列表做完整解析。 */
export const workflowSummarySchema = z.object({
  id: workflowSchema.shape.id,
  description: workflowSchema.shape.description,
  params: workflowSchema.shape.params,
});

/** 完整的 Workflow YAML 文档。 */
export type Workflow = z.infer<typeof workflowSchema>;
/** Workflow 中单个节点及其 I/O 声明。 */
export type WorkflowNode = z.infer<typeof nodeDefinitionSchema>;
/** 节点产物映射：键名由工作流定义，值统一为路径和类型配置。 */
export type NodeOutputs = WorkflowNode["outputs"];
/** 单个节点产物的路径和类型配置。 */
export type OutputSpec = z.infer<typeof outputSpecSchema>;
/** 单个工作流参数的声明。 */
export type ParamSpec = z.infer<typeof paramSpecSchema>;

/** 工作流选择列表中的轻量摘要，包含可供 start 使用和覆盖的参数定义。 */
export type WorkflowSummary = z.infer<typeof workflowSummarySchema>;
