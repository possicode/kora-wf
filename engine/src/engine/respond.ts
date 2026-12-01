import { branchKeys } from "../definition/graph.js";
import {
  ANSWER_PLACEHOLDER,
  ERROR_PLACEHOLDER,
  EngineAction,
  type ExecuteNext,
  type NodeHandoff,
  QUESTION_PLACEHOLDER,
  ReportStatus,
  type RequestNext,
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
    case StepStatus.RUNNING: {
      const base = handoff(run, step);
      return {
        action: EngineAction.EXECUTE_NODE,
        ...base,
        next: executeNext(base, branchKeys(nodeOfStep(run, step))),
      };
    }

    case StepStatus.WAITING: {
      const base = handoff(run, step);
      return {
        action: EngineAction.REQUEST_INPUT,
        ...base,
        question: pendingQuestion(step),
        next: requestNext(base),
      };
    }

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

/** advance 候选：按上报状态各一项；completed 有分支时每个分支一条。 */
function executeNext(handoff: NodeHandoff, branches: readonly string[]): ExecuteNext {
  const advance = `advance ${handoff.run_id} --ticket ${handoff.ticket} --status`;
  const completed = `${advance} ${ReportStatus.COMPLETED}`;
  return {
    completed:
      branches.length === 0 ? [completed] : branches.map((branch) => `${completed} --branch ${branch}`),
    waiting: `${advance} ${ReportStatus.WAITING} --question "${QUESTION_PLACEHOLDER}"`,
    failed: `${advance} ${ReportStatus.FAILED} --error "${ERROR_PLACEHOLDER}"`,
  };
}

function requestNext(handoff: NodeHandoff): RequestNext {
  return {
    answer: `answer ${handoff.run_id} --ticket ${handoff.ticket} --text "${ANSWER_PLACEHOLDER}"`,
  };
}
