import { EngineError, ErrorCode } from "../protocol/errors.ts";
import { ticketOf } from "../run/query.ts";
import type { Step, StepStatus } from "../run/schema.ts";

/**
 * 写命令对 head 的前置检查：ticket 匹配、状态正确。只读，失败即抛错，不动状态。
 */
export function assertHeadAccepts(
  runId: string,
  step: Step,
  ticket: string | undefined,
  expected: StepStatus,
  hint: string,
): void {
  const current = ticketOf(step);
  if (ticket === undefined) {
    throw new EngineError(
      ErrorCode.INVALID_INPUT,
      `Missing --ticket for run "${runId}"; current ticket is ${current}`,
    );
  }
  if (ticket !== current) {
    throw new EngineError(
      ErrorCode.STALE_TICKET,
      `Stale ticket for run "${runId}": current is ${current}, got ${ticket}`,
    );
  }
  if (step.status !== expected) {
    throw new EngineError(
      ErrorCode.INVALID_STATE,
      `Node "${step.node}" is ${step.status}; ${hint}`,
    );
  }
}
