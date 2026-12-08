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

/** run id 同时用作目录名，规则收紧以防路径穿越。 */
export function isRunId(value: unknown): value is string {
  return typeof value === "string" && RUN_ID.test(value);
}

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

/** 全部 run 的存放目录。 */
export function runsDir(dataDir: string): string {
  return path.join(dataDir, "runs");
}

export function runPaths(dataDir: string, runId: string): RunPaths {
  if (!isRunId(runId)) {
    throw new EngineError(ErrorCode.INVALID_INPUT, `Invalid run id: ${runId}`);
  }
  const dir = path.join(runsDir(dataDir), runId);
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

/** 形如 20261201-093000Z-weekly-report-3fa9c1。 */
export function newRunId(workflowId: string, now: Date): string {
  const timestamp = now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z")
    .replace("T", "-");
  return `${timestamp}-${workflowId}-${randomBytes(3).toString("hex")}`;
}
