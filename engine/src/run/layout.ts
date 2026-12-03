import { randomBytes } from "node:crypto";
import path from "node:path";
import { EngineError, ErrorCode } from "../protocol/errors.ts";

/**
 * run 在磁盘上的布局（唯一定义处）：
 *
 * <dataDir>/runs/<run_id>/
 *   run.json
 *   workflow.json            工作流快照
 *   run.lock                 写命令期间存在
 *   steps/<seq>-<node>/
 *     context.yaml
 *     output/
 */

const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9-]*$/;

export interface RunPaths {
  dir: string;
  stateFile: string;
  workflowFile: string;
  lockFile: string;
}

export interface StepPaths {
  dir: string;
  contextFile: string;
  outputDir: string;
}

export function runPaths(dataDir: string, runId: string): RunPaths {
  if (!RUN_ID.test(runId)) {
    throw new EngineError(ErrorCode.INVALID_INPUT, `Invalid run id: ${runId}`);
  }
  const dir = path.join(dataDir, "runs", runId);
  return {
    dir,
    stateFile: path.join(dir, "run.json"),
    workflowFile: path.join(dir, "workflow.json"),
    lockFile: path.join(dir, "run.lock"),
  };
}

export function stepPaths(runDir: string, step: { seq: number; node: string }): StepPaths {
  const dir = path.join(runDir, "steps", `${String(step.seq).padStart(3, "0")}-${step.node}`);
  return {
    dir,
    contextFile: path.join(dir, "context.yaml"),
    outputDir: path.join(dir, "output"),
  };
}

/** 形如 20261201-093000Z-webapp-3fa9c1。 */
export function newRunId(workflowId: string, now: Date): string {
  const timestamp = now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z")
    .replace("T", "-");
  return `${timestamp}-${workflowId}-${randomBytes(3).toString("hex")}`;
}
