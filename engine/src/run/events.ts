import type { StepOutputs } from "./schema.ts";

/** 时间线事件的类型。只在 engine 内部流转，不落盘。 */
export enum RunEventType {
  STEP_STARTED = "step_started",
  STEP_REJECTED = "step_rejected",
  STEP_WAITING = "step_waiting",
  STEP_ANSWERED = "step_answered",
  STEP_COMPLETED = "step_completed",
  STEP_FAILED = "step_failed",
  REWOUND = "rewound",
}

/**
 * 时间线上的事件。一个命令产出一组事件，applyEvents 依次应用后一次落盘。
 * 时间戳由调用方放进事件，applyEvent 因此保持纯函数。
 */
export type RunEvent =
  /** 追加一个 running step。 */
  | { type: RunEventType.STEP_STARTED; node: string; at: string }
  /** 派发前就失败（如输入无法解析、节点已达 max_visits）：追加一个 failed step。 */
  | { type: RunEventType.STEP_REJECTED; node: string; error: string; at: string }
  /** head 暂停，等待用户回答；outputs 为本次上报时已落盘的合格产物。 */
  | { type: RunEventType.STEP_WAITING; question: string; outputs: StepOutputs }
  /** head 收到回答，回到 running。 */
  | { type: RunEventType.STEP_ANSWERED; answer: string }
  | { type: RunEventType.STEP_COMPLETED; outputs: StepOutputs; branch?: string; at: string }
  | { type: RunEventType.STEP_FAILED; error: string; outputs: StepOutputs; at: string }
  /** 重试回退：fromSeq 及之后的有效 step 作废，由下一个追加的 step 取代。 */
  | { type: RunEventType.REWOUND; fromSeq: number };
