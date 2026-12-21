import { findNode } from "../../definition/graph.ts";
import type { EngineEnv, RetryInput, RunProgress } from "../../protocol/commands.ts";
import { EngineError, ErrorCode } from "../../protocol/errors.ts";
import { applyEvent } from "../../run/apply.ts";
import { type RunEvent, RunEventType } from "../../run/events.ts";
import { latestStep } from "../../run/query.ts";
import { formatTimestamp } from "../../run/schema.ts";
import { planDispatch } from "../dispatch.ts";
import { respond } from "../respond.ts";
import { persist, withRun } from "../run.ts";

/**
 * 从指定节点重试：回到该节点最近一次执行之前的时刻，重新执行它。
 * 该次执行及之后的 step 标记为作废，保留在磁盘上但不再参与派生与输入解析。
 * 任意 run 状态都可以重试；重试是用户的显式决定，不受 max_visits 限制。
 */
export async function retryRun(env: EngineEnv, input: RetryInput): Promise<RunProgress> {
  return withRun(env, input.runId, async (run) => {
    const node = findNode(run.workflow, input.node);
    if (!node) {
      throw new EngineError(
        ErrorCode.NOT_FOUND,
        `Workflow "${run.workflow.id}" has no node "${input.node}"`,
      );
    }
    const previous = latestStep(run.state, node.id);
    if (!previous) {
      throw new EngineError(
        ErrorCode.INVALID_STATE,
        `Node "${node.id}" has not run yet in run "${run.state.run_id}"; only executed nodes can be retried`,
      );
    }

    const at = formatTimestamp(new Date());
    const rewound: RunEvent = { type: RunEventType.REWOUND, fromSeq: previous.seq };
    const plan = await planDispatch({ ...run, state: applyEvent(run.state, rewound) }, node, at, {
      ignoreVisitLimit: true,
      resolveExternalSkill: env.resolveExternalSkill,
    });

    await persist(run, [rewound, ...plan.events], plan.step);
    return respond(run);
  });
}
