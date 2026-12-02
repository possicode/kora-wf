import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { z } from "zod";
import type { WorkflowDefinition, WorkflowSummary } from "../contract.js";
import { BoardError } from "../errors.js";
import { paramsSchema, workflowSchema } from "./schema.js";

/** 工作流 id，与文件名一致（同 engine）。 */
const WORKFLOW_NAME = /^[a-z][a-z0-9-]*$/;

/** 列出工作流；单个文件解析失败或 id 与文件名不一致时跳过（同 engine 的 choose）。 */
export async function listWorkflowSummaries(dir: string): Promise<WorkflowSummary[]> {
  if (!existsSync(dir)) return [];
  const names = (await readdir(dir))
    .filter((file) => file.endsWith(".yaml"))
    .map((file) => file.slice(0, -".yaml".length))
    .filter((name) => WORKFLOW_NAME.test(name))
    .sort();

  const items: WorkflowSummary[] = [];
  for (const name of names) {
    try {
      const document: unknown = YAML.parse(await readFile(path.join(dir, `${name}.yaml`), "utf8"));
      if (!isRecord(document) || document.id !== name) continue;
      const description = document.description;
      if (description !== undefined && typeof description !== "string") continue;
      const params = paramsSchema.safeParse(document.params);
      if (!params.success) continue;
      items.push({
        id: name,
        ...(description ? { description } : {}),
        params: params.data,
      });
    } catch {
      // 跳过无法解析的文件
    }
  }
  return items;
}

/** 解析 run 内的 workflow.json 快照；结构不符时抛 workflow_invalid。 */
export function parseSnapshot(document: unknown, origin: string): WorkflowDefinition {
  const parsed = workflowSchema.safeParse(document);
  if (!parsed.success) {
    throw new BoardError("workflow_invalid", `${origin}: ${z.prettifyError(parsed.error)}`);
  }
  const workflow = parsed.data;
  return {
    id: workflow.id,
    ...(workflow.description ? { description: workflow.description } : {}),
    params: workflow.params,
    nodes: workflow.nodes.map((node) => ({
      id: node.id,
      skill: node.skill,
      outputs: node.outputs,
      // 空串与缺省等价：两者都不写进画图数据
      ...(node.name ? { name: node.name } : {}),
      ...(node.next ? { next: node.next } : {}),
      ...(node.branch ? { branch: node.branch } : {}),
      ...(node.max_visits !== undefined ? { max_visits: node.max_visits } : {}),
    })),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
