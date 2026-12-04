import { existsSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { z } from "zod";
import type { NodeContext } from "../protocol/context.ts";
import { EngineError, ErrorCode } from "../protocol/errors.ts";
import { assertRunInvariants } from "./invariants.ts";
import type { RunPaths, StepPaths } from "./layout.ts";
import { type RunState, runStateSchema } from "./schema.ts";

/**
 * run 目录的磁盘读写：run.json、step 目录、run 级文件锁。
 */

/** 读取并校验 run.json；不存在为 NOT_FOUND，结构或不变量不合法为 RUN_CORRUPTED。 */
export async function readRunState(paths: RunPaths): Promise<RunState> {
  if (!existsSync(paths.stateFile)) {
    throw new EngineError(ErrorCode.NOT_FOUND, `Run not found: ${path.basename(paths.dir)}`);
  }
  let document: unknown;
  try {
    document = JSON.parse(await readFile(paths.stateFile, "utf8"));
  } catch (error) {
    throw corrupted(paths, error instanceof Error ? error.message : String(error));
  }
  const result = runStateSchema.safeParse(document);
  if (!result.success) throw corrupted(paths, z.prettifyError(result.error));
  assertRunInvariants(result.data);
  return result.data;
}

/** 原子写入 run.json：先写临时文件再 rename，读者不会看到半个文件。 */
export async function writeRunState(paths: RunPaths, state: RunState): Promise<void> {
  await mkdir(paths.dir, { recursive: true });
  const temporary = `${paths.stateFile}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, "utf8");
  await rename(temporary, paths.stateFile);
}

/**
 * 写入 step 的 context.yaml。fresh 时先清空 step 目录（新 step 不应残留任何旧文件），
 * 否则保留已有产物，只覆盖 context.yaml（同一 step 收到回答后）。
 */
export async function writeStepContext(
  paths: StepPaths,
  context: NodeContext,
  options: { fresh: boolean },
): Promise<void> {
  if (options.fresh) await rm(paths.dir, { recursive: true, force: true });
  await mkdir(paths.outputDir, { recursive: true });
  await writeFile(paths.contextFile, YAML.stringify(context), "utf8");
}

/**
 * 持有 run 级文件锁执行 fn。锁文件记录持有者 pid；持有者进程已不存在时视为残留锁并接管。
 */
export async function withRunLock<T>(paths: RunPaths, fn: () => Promise<T>): Promise<T> {
  await acquireLock(paths);
  try {
    return await fn();
  } finally {
    await rm(paths.lockFile, { force: true });
  }
}

async function acquireLock(paths: RunPaths, allowTakeover = true): Promise<void> {
  try {
    await writeFile(paths.lockFile, String(process.pid), { flag: "wx" });
    return;
  } catch (error) {
    if (errorCode(error) === "ENOENT") {
      throw new EngineError(ErrorCode.NOT_FOUND, `Run not found: ${path.basename(paths.dir)}`);
    }
    if (errorCode(error) !== "EEXIST") throw error;
  }

  if (allowTakeover && !(await isLockHeld(paths.lockFile))) {
    await rm(paths.lockFile, { force: true });
    return acquireLock(paths, false);
  }
  throw new EngineError(
    ErrorCode.RUN_LOCKED,
    `Run ${path.basename(paths.dir)} is being updated by another command; try again`,
  );
}

async function isLockHeld(lockFile: string): Promise<boolean> {
  const pid = Number((await readFile(lockFile, "utf8").catch(() => "")).trim());
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM：进程存在但无权发信号，仍视为持有。
    return errorCode(error) === "EPERM";
  }
}

function errorCode(error: unknown): string | undefined {
  return error instanceof Error && "code" in error ? String(error.code) : undefined;
}

function corrupted(paths: RunPaths, detail: string): EngineError {
  return new EngineError(ErrorCode.RUN_CORRUPTED, `${paths.stateFile}: ${detail}`);
}
