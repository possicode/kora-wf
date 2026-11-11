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
  stack: z.record(z.string(), z.unknown()).default({}),
  nodes: z.array(nodeDefinitionSchema).min(1),
});

export const nodeResultSchema = z.object({
  status: z.enum(["needs_input", "succeeded", "failed"]),
  summary: z.string().default(""),
  questions: z.array(z.string()).default([]),
});

export const artifactStateSchema = z.object({
  path: z.string(),
  type: z.enum(["file", "directory"]),
  sha256: z.string(),
  size: z.number().int().nonnegative(),
});

export const nodeRunStateSchema = z.object({
  status: z
    .enum(["pending", "running", "waiting_input", "succeeded", "failed"])
    .default("pending"),
  attempt: z.number().int().nonnegative().default(0),
  summary: z.string().optional(),
  questions: z.array(z.string()).default([]),
  outputs: z.record(z.string(), artifactStateSchema).default({}),
  error: z.string().optional(),
  started_at: z.string().optional(),
  finished_at: z.string().optional(),
});

export const runStateSchema = z.object({
  schema_version: z.literal(1),
  run_id: z.string(),
  workflow_id: z.string(),
  workflow_version: z.string(),
  params: z.record(z.string(), z.unknown()),
  status: z.enum(["running", "waiting_input", "succeeded", "failed"]),
  current_node: z.string().optional(),
  nodes: z.record(z.string(), nodeRunStateSchema),
  created_at: z.string(),
  updated_at: z.string(),
});

export type Workflow = z.infer<typeof workflowSchema>;
export type WorkflowNode = z.infer<typeof nodeDefinitionSchema>;
export type OutputSpec = z.infer<typeof outputSpecSchema>;
export type NodeResult = z.infer<typeof nodeResultSchema>;
export type ArtifactState = z.infer<typeof artifactStateSchema>;
export type NodeRunState = z.infer<typeof nodeRunStateSchema>;
export type RunState = z.infer<typeof runStateSchema>;

export interface WorkflowSummary {
  id: string;
  description?: string;
  params: Workflow["params"];
}

export type EngineResult =
  | {
      status: "choose_workflow";
      workflows: WorkflowSummary[];
    }
  | {
      status: "ready";
      run_id: string;
      node_id: string;
      skill: string;
      attempt: number;
      context_path: string;
      output_directory: string;
    }
  | {
      status: "needs_input";
      run_id: string;
      node_id: string;
      summary: string;
      questions: string[];
      outputs: Record<string, ArtifactState>;
    }
  | {
      status: "succeeded";
      run_id: string;
      summary: string;
      outputs: Record<string, ArtifactState>;
    }
  | {
      status: "failed";
      run_id: string;
      node_id?: string;
      error: string;
      outputs: Record<string, ArtifactState>;
    };
