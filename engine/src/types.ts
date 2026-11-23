import path from "node:path";
import { z } from "zod";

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

/** Agent 通过 advance 提交的节点结果状态。 */
export const nodeReportStatuses = ["completed", "waiting", "failed"] as const;
/** Engine 持久化在 run.json 中的节点生命周期状态。 */
export const nodeStatuses = [
  "pending",
  "running",
  "waiting",
  "completed",
  "failed",
  "skipped",
] as const;
/** Engine 返回给 Agent 的全部动作类型。 */
export const engineActions = [
  "choose_workflow",
  "execute_node",
  "request_input",
  "report_success",
  "report_failure",
] as const;

/** Agent 提交的节点结果；每种状态只携带该状态需要的字段。 */
export const nodeReportSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("completed"),
    branch: z.string().min(1).optional(),
  }),
  z.object({
    status: z.literal("waiting"),
    question: z.string().min(1),
  }),
  z.object({
    status: z.literal("failed"),
    error: z.string().min(1),
  }),
]);

/** 写入 context.yaml 的节点执行上下文，是 Engine 与节点技能之间的输入协议。 */
export const nodeContextSchema = z.object({
  run_id: z.string(),
  workflow: z.string(),
  workflow_description: z.string().optional(),
  node: z.object({
    id: z.string(),
    name: z.string().optional(),
    skill: z.string(),
  }),
  workspace_root: z.string(),
  output_directory: z.string(),
  inputs: z.record(z.string(), z.unknown()),
  outputs: z.record(z.string(), outputSpecSchema),
  branches: z.array(z.string()),
});

/** run.json 中已收集产物的绝对路径和类型，用于断点续跑和下游输入解析。 */
export const artifactStateSchema = z.object({
  path: z.string().refine((value) => path.isAbsolute(value), "Artifact path must be absolute"),
  type: z.enum(["file", "directory"]),
});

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
  params: z.record(z.string(), z.unknown()),
  status: z.enum(["running", "waiting", "completed", "failed"]),
  revision: z.number().int().nonnegative(),
  current_node_id: z.string().optional(),
  nodes: z.record(z.string(), nodeRunStateSchema),
});

/** 完整的 Workflow YAML 文档。 */
export type Workflow = z.infer<typeof workflowSchema>;
/** Workflow 中单个节点及其 I/O 声明。 */
export type WorkflowNode = z.infer<typeof nodeDefinitionSchema>;
/** 单个节点产物的路径和类型配置。 */
export type OutputSpec = z.infer<typeof outputSpecSchema>;
/** 单个工作流参数的声明。 */
export type ParamSpec = z.infer<typeof paramSpecSchema>;
/** Agent 向 Engine 提交的节点汇报。 */
export type NodeReport = z.infer<typeof nodeReportSchema>;
/** 写入 context.yaml 的节点执行上下文。 */
export type NodeContext = z.infer<typeof nodeContextSchema>;
/** run.json 中记录的一个已收集产物。 */
export type ArtifactState = z.infer<typeof artifactStateSchema>;
/** run.json 中单个节点的运行状态。 */
export type NodeRunState = z.infer<typeof nodeRunStateSchema>;
/** run.json 中整条工作流运行实例的状态。 */
export type RunState = z.infer<typeof runStateSchema>;

/** 工作流选择列表中的轻量摘要，包含可供 start 使用和覆盖的参数定义。 */
export interface WorkflowSummary {
  id: string;
  description?: string;
  params: Record<string, ParamSpec>;
}

/** Engine 命令的判别联合返回值，Agent 根据 action 决定下一步操作。 */
export type EngineResult =
  | {
      action: "choose_workflow";
      workflows: WorkflowSummary[];
    }
  | {
      action: "execute_node";
      run_id: string;
      node_id: string;
      skill: string;
      revision: number;
      context_path: string;
      output_directory: string;
    }
  | {
      action: "request_input";
      run_id: string;
      node_id: string;
      skill: string;
      question: string;
      revision: number;
      context_path: string;
      output_directory: string;
    }
  | {
      action: "report_success";
      run_id: string;
      outputs: Record<string, ArtifactState>;
    }
  | {
      action: "report_failure";
      run_id: string;
      node_id?: string;
      error: string;
      outputs: Record<string, ArtifactState>;
    };
