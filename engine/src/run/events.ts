import type { StepOutputs } from "./schema.js";

/**
 * 时间线上的事件。一个命令产出一组事件，reduce 依次应用后一次落盘。
 * 时间戳由调用方放进事件，reduce 因此保持纯函数。
 */
export type RunEvent =
  /** 追加一个 running step。 */
  | { type: "step_started"; node: string; at: string }
  /** 派发前就失败（如输入无法解析）：追加一个 failed step。 */
  | { type: "step_rejected"; node: string; error: string; at: string }
  /** head 暂停，等待用户回答。 */
  | { type: "step_waiting"; question: string }
  /** head 收到回答，回到 running。 */
  | { type: "step_answered"; answer: string }
  | { type: "step_completed"; outputs: StepOutputs; branch?: string; at: string }
  | { type: "step_failed"; error: string; at: string }
  /** 重试回退：fromSeq 及之后的有效 step 作废，由下一个追加的 step 取代。 */
  | { type: "rewound"; fromSeq: number };
