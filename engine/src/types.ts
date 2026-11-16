import { z } from "zod";

export const outputSpecSchema = z.object({
  path: z.string().min(1),
  type: z.enum(["file", "directory"]).default("file"),
  required: z.boolean().default(true),
});

export const paramSpecSchema = z.object({
  type: z.enum(["string", "number", "boolean", "path"]).default("string"),
  required: z.boolean().default(false),
  default: z.unknown().optional(),
  description: z.string().optional(),
});

export const nodeDefinitionSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9_-]*$/),
  name: z.string().optional(),
  skill: z.string().regex(/^[a-z][a-z0-9-]*$/),
  needs: z.array(z.string()).default([]),
  inputs: z.record(z.string(), z.unknown()).default({}),
  outputs: z.record(z.string(), outputSpecSchema),
});

export const workflowSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]*$/),
  description: z.string().optional(),
  params: z.record(z.string(), paramSpecSchema).default({}),
  nodes: z.array(nodeDefinitionSchema).min(1),
});

export const nodeReportStatuses = ["completed", "waiting", "failed"] as const;
export const nodeStatuses = ["pending", "running", "waiting", "completed", "failed"] as const;
export const engineActions = [
  "choose_workflow",
  "execute_node",
  "request_input",
  "report_success",
  "report_failure",
] as const;

export const nodeReportSchema = z.object({
  status: z.enum(nodeReportStatuses),
  summary: z.string().default(""),
  questions: z.array(z.string()).default([]),
});

// Agent -> Engine protocol for the node currently being executed. The report is
// stored in run.json (current block) instead of a per-node result file.
export const currentWorkSchema = z.object({
  node: z.string(),
  status: z.enum(["running", ...nodeReportStatuses]),
  summary: z.string().default(""),
  questions: z.array(z.string()).default([]),
});

export const artifactStateSchema = z.object({
  path: z.string(),
  type: z.enum(["file", "directory"]),
  sha256: z.string(),
  size: z.number().int().nonnegative(),
});

export const nodeRoundStateSchema = z.object({
  attempt: z.number().int().nonnegative(),
  round: z.number().int().positive(),
  status: z.enum(["waiting", "completed", "failed"]),
  summary: z.string().default(""),
  questions: z.array(z.string()).default([]),
  outputs: z.record(z.string(), artifactStateSchema).default({}),
  error: z.string().optional(),
  recorded_at: z.string(),
});

// Engine-owned persisted lifecycle. This is intentionally separate from the
// Agent -> Engine node report protocol above.
export const nodeRunStateSchema = z.object({
  status: z.enum(nodeStatuses).default("pending"),
  attempt: z.number().int().nonnegative().default(0),
  rounds: z.array(nodeRoundStateSchema).default([]),
  outputs: z.record(z.string(), artifactStateSchema).default({}),
  error: z.string().optional(),
  started_at: z.string().optional(),
  finished_at: z.string().optional(),
});

export const runStateSchema = z.object({
  schema_version: z.literal(2),
  run_id: z.string(),
  workflow_id: z.string(),
  workflow_version: z.string(),
  params: z.record(z.string(), z.unknown()),
  status: z.enum(["running", "waiting", "completed", "failed"]),
  current: currentWorkSchema.optional(),
  nodes: z.record(z.string(), nodeRunStateSchema),
  created_at: z.string(),
  updated_at: z.string(),
});

export type Workflow = z.infer<typeof workflowSchema>;
export type WorkflowNode = z.infer<typeof nodeDefinitionSchema>;
export type OutputSpec = z.infer<typeof outputSpecSchema>;
export type NodeReport = z.infer<typeof nodeReportSchema>;
export type ArtifactState = z.infer<typeof artifactStateSchema>;
export type NodeRunState = z.infer<typeof nodeRunStateSchema>;
export type NodeRoundState = z.infer<typeof nodeRoundStateSchema>;
export type RunState = z.infer<typeof runStateSchema>;

export interface WorkflowSummary {
  id: string;
  description?: string;
}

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
      attempt: number;
      context_path: string;
      output_directory: string;
    }
  | {
      action: "request_input";
      run_id: string;
      node_id: string;
      summary: string;
      questions: string[];
      outputs: Record<string, ArtifactState>;
    }
  | {
      action: "report_success";
      run_id: string;
      summary: string;
      outputs: Record<string, ArtifactState>;
    }
  | {
      action: "report_failure";
      run_id: string;
      node_id?: string;
      error: string;
      outputs: Record<string, ArtifactState>;
    };
