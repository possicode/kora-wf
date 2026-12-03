import { EngineError, ErrorCode } from "../protocol/errors.ts";
import { activeSteps } from "./query.ts";
import { type RunState, StepStatus } from "./schema.ts";

/**
 * 时间线自身的不变量，加载时检查；违反说明 run.json 被改坏了。
 * 「head 为 completed 时后继必须是终点」需要工作流定义，由 engine 层检查。
 */
export function assertRunInvariants(state: RunState): void {
  const corrupted = (message: string): EngineError =>
    new EngineError(ErrorCode.RUN_CORRUPTED, `Run "${state.run_id}": ${message}`);

  if (state.steps.length === 0) throw corrupted("timeline is empty");

  state.steps.forEach((step, index) => {
    if (step.seq !== index + 1) throw corrupted(`step ${index + 1} has seq ${step.seq}`);
    const by = step.superseded_by;
    if (by !== undefined && (by <= step.seq || by > state.steps.length)) {
      throw corrupted(`step ${step.seq} is superseded by unknown step ${by}`);
    }
  });

  const active = activeSteps(state);
  for (const step of active.slice(0, -1)) {
    if (step.status !== StepStatus.COMPLETED) {
      throw corrupted(`step ${step.seq} is ${step.status} but is not the latest step`);
    }
  }
}
