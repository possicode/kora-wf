import {
  EngineAction,
  type NodeHandoff,
  type RunProgress,
} from "../protocol/commands.js";
import { stepPaths } from "../run/layout.js";
import { headStep, latestOutputs, pendingQuestion, ticketOf } from "../run/query.js";
import { type Step, StepStatus } from "../run/schema.js";
import { type Run, nodeOfStep } from "./run.js";

/** 把 run 当前状态翻译成对外返回值；只看 head，不做任何迁移。 */
export function respond(run: Run): RunProgress {
  const step = headStep(run.state);
  switch (step.status) {
    case StepStatus.RUNNING:
      return { action: EngineAction.EXECUTE_NODE, ...handoff(run, step) };

    case StepStatus.WAITING:
      return {
        action: EngineAction.REQUEST_INPUT,
        ...handoff(run, step),
        question: pendingQuestion(step),
      };

    case StepStatus.COMPLETED:
      return {
        action: EngineAction.RUN_SUCCEEDED,
        run_id: run.state.run_id,
        outputs: latestOutputs(run.state),
      };

    case StepStatus.FAILED:
      return {
        action: EngineAction.RUN_FAILED,
        run_id: run.state.run_id,
        node_id: step.node,
        error: step.error ?? "Node failed",
        outputs: latestOutputs(run.state),
      };
  }
}

function handoff(run: Run, step: Step): NodeHandoff {
  const paths = stepPaths(run.paths.dir, step);
  return {
    run_id: run.state.run_id,
    node_id: step.node,
    skill: nodeOfStep(run, step).skill,
    ticket: ticketOf(step),
    context_path: paths.contextFile,
    output_directory: paths.outputDir,
  };
}
