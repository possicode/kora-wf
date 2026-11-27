import path from "node:path";

/**
 * run 在磁盘上的布局（唯一定义处）：
 *
 * <dataDir>/runs/<run_id>/
 *   run.json
 *   nodes/<node_id>/
 *     context.yaml
 *     output/
 *
 * dataDir 由入口解析后经 EngineEnv 传入（默认 ~/.kora-wf/workflow），这里不读环境变量。
 */

const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9-]*$/;

export function runDirectory(dataDir: string, runId: string): string {
  if (!RUN_ID.test(runId)) {
    throw new Error(`Invalid run id: ${runId}`);
  }
  return path.join(dataDir, "runs", runId);
}

export function runFilePath(runDir: string): string {
  return path.join(runDir, "run.json");
}

export interface NodePaths {
  /** 节点工作目录，重试时整体删除。 */
  dir: string;
  /** 节点产物目录，即 context.yaml 中的 output_directory。 */
  outputDir: string;
  contextPath: string;
}

export function nodePaths(runDir: string, nodeId: string): NodePaths {
  const dir = path.join(runDir, "nodes", nodeId);
  return {
    dir,
    outputDir: path.join(dir, "output"),
    contextPath: path.join(dir, "context.yaml"),
  };
}
