import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { BoardError, messageOf } from "../errors.js";
import { isRecord, optionalString } from "../json.js";
import type { ParamSpec, WorkflowDefinition } from "../types.js";
import { failWith, parseParams, parseWorkflow } from "./parse.js";

/** 工作流 id，与文件名一致（同 engine）。 */
const WORKFLOW_NAME = /^[a-z][a-z0-9-]*$/;

export interface WorkflowListItem {
  id: string;
  description?: string;
  params: Record<string, ParamSpec>;
}

/** 列出工作流；单个文件解析失败或 id 与文件名不一致时跳过（同 engine 的 choose）。 */
export async function listWorkflows(dir: string): Promise<WorkflowListItem[]> {
  if (!existsSync(dir)) return [];
  const names = (await readdir(dir))
    .filter((file) => file.endsWith(".yaml"))
    .map((file) => file.slice(0, -".yaml".length))
    .filter((name) => WORKFLOW_NAME.test(name))
    .sort();

  const items: WorkflowListItem[] = [];
  for (const name of names) {
    try {
      const document: unknown = YAML.parse(await readFile(path.join(dir, `${name}.yaml`), "utf8"));
      if (!isRecord(document) || document.id !== name) continue;
      const fail = failWith(name);
      const description = optionalString(document, "description", fail);
      items.push({
        id: name,
        ...(description ? { description } : {}),
        params: parseParams(document.params, fail),
      });
    } catch {
      // 跳过无法解析的文件
    }
  }
  return items;
}

/** 按 id 读取工作流 YAML。 */
export async function loadWorkflow(dir: string, id: string): Promise<WorkflowDefinition> {
  if (!WORKFLOW_NAME.test(id)) {
    throw new BoardError("invalid_input", `Invalid workflow id: ${id}`);
  }
  const source = path.join(dir, `${id}.yaml`);
  if (!existsSync(source)) {
    throw new BoardError("not_found", `Workflow "${id}" not found in: ${dir}`);
  }
  let document: unknown;
  try {
    document = YAML.parse(await readFile(source, "utf8"));
  } catch (error) {
    throw new BoardError("workflow_invalid", `${source}: ${messageOf(error)}`);
  }
  const workflow = parseWorkflow(document, source);
  if (workflow.id !== id) {
    throw new BoardError(
      "workflow_invalid",
      `${source}: workflow id "${workflow.id}" does not match file name "${id}"`,
    );
  }
  return workflow;
}
