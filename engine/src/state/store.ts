import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { runDirectory, runFilePath } from "./layout.js";
import { type RunState, runStateSchema } from "./schema.js";

/**
 * run.json 的读写。只负责持久化，不涉及工作流定义；
 * 把状态和工作流组装成完整 Run 由 core/run.ts 完成。
 */

/** 持久化层视角的 run：运行状态 + 所在目录。 */
export interface StoredRun {
  state: RunState;
  dir: string;
}

/** 按 run id 读取并校验 <dataDir>/runs/<run_id>/run.json；不存在或结构不合法直接报错。 */
export async function readRun(dataDir: string, runId: string): Promise<StoredRun> {
  const dir = runDirectory(dataDir, runId);
  if (!existsSync(runFilePath(dir))) {
    throw new Error(`Run not found: ${runId}`);
  }
  const state = runStateSchema.parse(
    JSON.parse(await readFile(runFilePath(dir), "utf8")),
  );
  return { state, dir };
}

/** 原子写入 run.json（先写临时文件再 rename）。 */
export async function writeRun(run: StoredRun): Promise<void> {
  await mkdir(run.dir, { recursive: true });
  const runFile = runFilePath(run.dir);
  const temporary = `${runFile}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(run.state, null, 2)}\n`, "utf8");
  await rename(temporary, runFile);
}
