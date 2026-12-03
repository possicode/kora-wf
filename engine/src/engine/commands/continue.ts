import type { ContinueInput, EngineEnv, RunProgress } from "../../protocol/commands.ts";
import { respond } from "../respond.ts";
import { loadRun } from "../run.ts";

/**
 * 接着一个已有 run：只读，原样返回当前状态。
 * 运行中 → 同一 ticket 的 execute_node；等待中 → 重放问题；终态 → 终态结果。
 */
export async function continueRun(env: EngineEnv, input: ContinueInput): Promise<RunProgress> {
  return respond(await loadRun(env, input.runId));
}
