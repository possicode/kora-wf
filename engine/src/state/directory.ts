import { mkdir, rm, writeFile } from "node:fs/promises";
import YAML from "yaml";
import { type NodePaths, nodePaths } from "./layout.js";

/**
 * 节点目录的磁盘操作（context.yaml 与 output/）。
 * core/ 只决定写什么内容，怎么写、写到哪都在这里。
 */

export interface PrepareNodeDirectoryOptions {
  /** true：先清空整个节点目录再重建；false：保留已有产物，只覆盖 context.yaml。 */
  reset: boolean;
}

/**
 * 为一次节点执行准备节点目录：按需清空、确保 output/ 存在、写入 context.yaml。
 * context 由调用方组装，这里只负责序列化落盘。
 */
export async function prepareNodeDirectory(
  runDir: string,
  nodeId: string,
  context: object,
  options: PrepareNodeDirectoryOptions,
): Promise<NodePaths> {
  const paths = nodePaths(runDir, nodeId);
  if (options.reset) await discardNodeDirectory(runDir, nodeId);
  await mkdir(paths.outputDir, { recursive: true });
  await writeFile(paths.contextPath, YAML.stringify(context), "utf8");
  return paths;
}

/** 删除节点目录（context.yaml 与全部产物）。 */
export async function discardNodeDirectory(runDir: string, nodeId: string): Promise<void> {
  await rm(nodePaths(runDir, nodeId).dir, { recursive: true, force: true });
}
