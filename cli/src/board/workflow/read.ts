import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { isRecord, optionalString } from "../json.js";
import type { WorkflowSummary } from "../types.js";
import { failWith, parseParams } from "./parse.js";

/** 工作流 id，与文件名一致（同 engine）。 */
const WORKFLOW_NAME = /^[a-z][a-z0-9-]*$/;

/** 列出工作流；单个文件解析失败或 id 与文件名不一致时跳过（同 engine 的 choose）。 */
export async function listWorkflows(dir: string): Promise<WorkflowSummary[]> {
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
