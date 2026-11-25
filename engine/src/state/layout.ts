import os from "node:os";
import path from "node:path";

/**
 * run 在磁盘上的布局（唯一定义处）：
 *
 * ~/.kora-wf/workflow/runs/<run_id>/
 *   run.json
 *   nodes/<node_id>/
 *     context.yaml
 *     output/
 */

const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9-]*$/;

/**
 * 所有 run 的状态与产物统一存放在用户目录下的 `~/.kora-wf/workflow`，
 * 与具体工作区解耦。可用环境变量 `KORA_WF_DATA_DIR` 覆盖（主要供测试隔离使用）。
 */
export function runsDataDirectory(): string {
  const override = process.env.KORA_WF_DATA_DIR;
  if (override && override.length > 0) return override;
  return path.join(os.homedir(), ".kora-wf", "workflow");
}

export function runDirectory(runId: string): string {
  if (!RUN_ID.test(runId)) {
    throw new Error(`Invalid run id: ${runId}`);
  }
  return path.join(runsDataDirectory(), "runs", runId);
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
