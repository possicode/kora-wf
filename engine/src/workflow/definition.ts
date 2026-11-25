import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { z } from "zod";
import {
  type Workflow,
  type WorkflowSummary,
  workflowSchema,
} from "./schema.js";
import { validateWorkflowGraph } from "./graph.js";

const WORKFLOW_NAME = /^[a-z][a-z0-9-]*$/;

export const WORKFLOW_DIRECTORY_LABEL = ".agents/skills/kora-wf/workflows";

export function workflowDirectory(skillRoot: string): string {
  return path.join(skillRoot, "workflows");
}

const workflowSummarySchema = z.object({
  id: workflowSchema.shape.id,
  description: workflowSchema.shape.description,
  params: workflowSchema.shape.params,
});

function sha256(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

export async function listWorkflows(skillRoot: string): Promise<WorkflowSummary[]> {
  const directory = workflowDirectory(skillRoot);
  if (!existsSync(directory)) return [];

  const names = (await readdir(directory))
    .filter((file) => file.endsWith(".yaml"))
    .map((file) => file.slice(0, -".yaml".length))
    .filter((name) => WORKFLOW_NAME.test(name))
    .sort();

  const summaries: WorkflowSummary[] = [];
  for (const name of names) {
    try {
      const source = await readFile(path.join(directory, `${name}.yaml`), "utf8");
      const summary = workflowSummarySchema.parse(YAML.parse(source));
      if (summary.id !== name) continue;
      summaries.push({
        id: summary.id,
        ...(summary.description ? { description: summary.description } : {}),
        params: structuredClone(summary.params),
      });
    } catch {
      // 跳过无法解析的文件，避免单个坏工作流阻断整个清单
    }
  }
  return summaries;
}

export async function loadWorkflow(
  skillRoot: string,
  workflowName: string,
): Promise<{ workflow: Workflow; digest: string }> {
  if (!WORKFLOW_NAME.test(workflowName)) {
    throw new Error(`Invalid workflow name: ${workflowName}`);
  }

  const filePath = path.join(workflowDirectory(skillRoot), `${workflowName}.yaml`);
  if (!existsSync(filePath)) {
    throw new Error(
      `Workflow not found: ${WORKFLOW_DIRECTORY_LABEL}/${workflowName}.yaml`,
    );
  }

  const source = await readFile(filePath, "utf8");
  const parsed = workflowSchema.parse(YAML.parse(source));
  if (parsed.id !== workflowName) {
    throw new Error(`Workflow id "${parsed.id}" does not match file name "${workflowName}"`);
  }

  validateWorkflowGraph(parsed);
  validateSkills(skillRoot, parsed);
  return { workflow: parsed, digest: sha256(JSON.stringify(parsed)) };
}

function validateSkills(skillRoot: string, workflow: Workflow): void {
  const skillsRoot = path.dirname(skillRoot);
  for (const node of workflow.nodes) {
    if (!existsSync(path.join(skillsRoot, node.skill, "SKILL.md"))) {
      throw new Error(`Node "${node.id}" references missing skill "${node.skill}"`);
    }
  }
}
