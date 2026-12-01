import type { AnswerInput, EngineEnv, RunProgress } from "../../protocol/commands.js";
import { type RunEvent, RunEventType } from "../../run/events.js";
import { stepPaths } from "../../run/layout.js";
import { applyEvent } from "../../run/apply.js";
import { headStep, runStatus } from "../../run/query.js";
import { RunStatus, StepStatus } from "../../run/schema.js";
import { buildContext } from "../dispatch.js";
import { assertHeadAccepts } from "../guards.js";
import { resolveInputs } from "../inputs.js";
import { respond } from "../respond.js";
import { nodeOfStep, persist, withRun } from "../run.js";

/**
 * 记录用户对等待中问题的回答：同一 step 回到 running，问答写入 context.yaml，
 * 返回新 ticket 的 execute_node。
 */
export async function answerRun(env: EngineEnv, input: AnswerInput): Promise<RunProgress> {
  return withRun(env, input.runId, async (run) => {
    if (runStatus(run.state) !== RunStatus.ACTIVE) return respond(run);

    const step = headStep(run.state);
    assertHeadAccepts(
      run.state.run_id,
      step,
      input.ticket,
      StepStatus.WAITING,
      "there is no pending question to answer",
    );
    const node = nodeOfStep(run, step);
    const event: RunEvent = { type: RunEventType.STEP_ANSWERED, answer: input.answer };
    const answered = headStep(applyEvent(run.state, event));

    // 等待期间时间线没有其他变化，重新解析得到与派发时相同的输入。
    const paths = stepPaths(run.paths.dir, step);
    const { inputs } = resolveInputs(node, run.state);
    const context = buildContext(
      run,
      node,
      { seq: step.seq, outputDir: paths.outputDir },
      inputs,
      answered.interactions,
    );

    await persist(run, [event], { paths, context, fresh: false });
    return respond(run);
  });
}
