/**
 * 命令错误：这次调用没有产生合法的状态迁移，run.json 保持不变。
 *
 * 与 run_failed 的分界只有一条：这个失败是不是 run 自己的状态。按顺序三问，命中即停：
 * 1. 调用本身无效或过期？（参数格式、ticket 过期、分支键不属于节点、缺必需参数、名字不存在）
 *    → 抛 EngineError，不动状态。run 是健康的，改参数再调一次即可。
 * 2. run.json、工作流快照或已记录的产物已不可信？→ 抛 RUN_CORRUPTED，不动状态。
 *    写入 failed 只会把损坏伪装成一次正常失败。
 * 3. 都不是，是 run 自己走不下去（节点上报 failed、产物不合格、派发时输入无法解析、
 *    节点已达 max_visits）→ 写入一个 failed step，返回 run_failed。retry 是合理的下一步。
 */
export enum ErrorCode {
  INVALID_INPUT = "invalid_input",
  NOT_FOUND = "not_found",
  STALE_TICKET = "stale_ticket",
  INVALID_STATE = "invalid_state",
  WORKFLOW_INVALID = "workflow_invalid",
  RUN_CORRUPTED = "run_corrupted",
  RUN_LOCKED = "run_locked",
  /** 引擎未预期的异常（IO 错误、引擎缺陷），不是调用方能修正的问题。 */
  INTERNAL = "internal",
}

export class EngineError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = "EngineError";
    this.code = code;
  }
}

/** 命令错误的输出形状：没有 action，只有 error。 */
export interface ErrorResult {
  error: { code: ErrorCode; message: string };
}

export function toErrorResult(error: unknown): ErrorResult {
  if (error instanceof EngineError) {
    return { error: { code: error.code, message: error.message } };
  }
  const message = error instanceof Error ? error.message : String(error);
  return { error: { code: ErrorCode.INTERNAL, message } };
}
