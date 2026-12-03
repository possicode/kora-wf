import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { z } from "zod";
import type { WorkflowDefinition, WorkflowSummary } from "../contract.ts";
import { workflowSchema, workflowSummarySchema } from "./schema.ts";

/** 工作流 id，与文件名一致（同 engine）。 */
const WORKFLOW_NAME = /^[a-z][a-z0-9-]*$/;

/** 列出工作流目录下的全部工作流，按 id 排序。 */
export async function listWorkflowSummaries(dir: string): Promise<WorkflowSummary[]> {
  if (!existsSync(dir)) return [];
  const names = (await readdir(dir))
    .filter((file) => file.endsWith(".yaml"))
    .map((file) => file.slice(0, -".yaml".length))
    .filter((name) => WORKFLOW_NAME.test(name))
    .sort();

  const summaries = await Promise.all(names.map((name) => readSummary(dir, name)));
  return summaries.filter((summary) => summary !== null);
}

/** 解析 run 内的 workflow.json 快照；结构不符时抛 Error，由调用方决定响应码。 */
export function parseSnapshot(document: unknown): WorkflowDefinition {
  const parsed = workflowSchema.safeParse(document);
  if (!parsed.success) throw new Error(z.prettifyError(parsed.error));
  const { id, description, params, nodes } = parsed.data;
  // 空串与缺省等价：两者都不写进画图数据；looseObject 带进来的其他字段也在这里丢掉
  return {
    id,
    ...(description ? { description } : {}),
    params,
    nodes: nodes.map(({ id, skill, outputs, name, next, branch, max_visits }) => ({
      id,
      skill,
      outputs,
      ...(name ? { name } : {}),
      ...(next ? { next } : {}),
      ...(branch ? { branch } : {}),
      ...(max_visits !== undefined ? { max_visits } : {}),
    })),
  };
}

/** 单个工作流的摘要；无法解析或 id 与文件名不一致时返回 null，由调用方跳过（同 engine 的 choose）。 */
async function readSummary(dir: string, name: string): Promise<WorkflowSummary | null> {
  try {
    const document: unknown = YAML.parse(await readFile(path.join(dir, `${name}.yaml`), "utf8"));
    const parsed = workflowSummarySchema.safeParse(document);
    if (!parsed.success || parsed.data.id !== name) return null;
    const { description, params } = parsed.data;
    return { id: name, ...(description ? { description } : {}), params };
  } catch {
    return null;
  }
}
