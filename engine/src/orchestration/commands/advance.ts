import type { WorkflowNode } from "../../definition/schema.ts";
import { type OutputScan, scanOutputs } from "../../artifacts/scan.ts";
import {
  type AdvanceInput,
  type EngineEnv,
  type NodeReport,
  ReportStatus,
  type RunProgress,
} from "../../protocol/commands.ts";
import { EngineError, ErrorCode } from "../../protocol/errors.ts";
import { applyEvent } from "../../run/apply.ts";
import { type RunEvent, RunEventType } from "../../run/events.ts";
import { stepPaths } from "../../run/layout.ts";
import { headStep, runStatus } from "../../run/query.ts";
import { formatTimestamp, RunStatus, StepStatus } from "../../run/schema.ts";
import { type DispatchPlan, planDispatch } from "../dispatch.ts";
import { assertHeadAccepts } from "../guards.ts";
import { respond } from "../respond.ts";
import { nodeOfStep, persist, withRun } from "../run.ts";
import { successorOf } from "../schedule.ts";

/**
 * 提交当前节点的结果：
 * - waiting → 记录问题，返回 request_input；
 * - failed，或 completed 但产物不合格 → 返回 run_failed；
 * - completed → 在同一次提交里派发后继；没有后继则 run 成功。
 */
export async function advanceRun(env: EngineEnv, input: AdvanceInput): Promise<RunProgress> {
  return withRun(env, input.runId, async (run) => {
    if (runStatus(run.state) !== RunStatus.ACTIVE) return respond(run);

    const step = headStep(run.state);
    assertHeadAccepts(
      run.state.run_id,
      step,
      input.ticket,
      StepStatus.RUNNING,
      "answer the pending question before reporting",
    );
    const node = nodeOfStep(run, step);
    const branch = selectedBranch(node, input.report);

    const scan = await scanOutputs(stepPaths(run.paths.dir, step).outputDir, node.outputs);
    const at = formatTimestamp(new Date());
    const outcome = reportEvent(input.report, scan, branch, at);

    let plan: DispatchPlan = { events: [] };
    if (outcome.type === RunEventType.STEP_COMPLETED) {
      const next = successorOf(run.workflow, node, branch);
      if (next) {
        plan = await planDispatch({ ...run, state: applyEvent(run.state, outcome) }, next, at, {
          resolveExternalSkill: env.resolveExternalSkill,
        });
      }
    }

    await persist(run, [outcome, ...plan.events], plan.step);
    return respond(run);
  });
}

/**
 * 分支节点完成时必须选一个已声明的分支键；其他情况忽略 --branch。
 * 这是对调用的校验，必须在任何写入之前完成。
 */
function selectedBranch(node: WorkflowNode, report: NodeReport): string | undefined {
  if (report.status !== ReportStatus.COMPLETED || !node.branch) return undefined;
  const keys = Object.keys(node.branch).join(", ");
  if (report.branch === undefined) {
    throw new EngineError(
      ErrorCode.INVALID_INPUT,
      `Node "${node.id}" must report a branch; use one of ${keys}`,
    );
  }
  if (!Object.hasOwn(node.branch, report.branch)) {
    throw new EngineError(
      ErrorCode.INVALID_INPUT,
      `Unknown branch "${report.branch}" for node "${node.id}"; use one of ${keys}`,
    );
  }
  return report.branch;
}

/** 上报 + 产物扫描 → head 的结果事件。 */
function reportEvent(
  report: NodeReport,
  scan: OutputScan,
  branch: string | undefined,
  at: string,
): RunEvent {
  switch (report.status) {
    case ReportStatus.WAITING:
      return { type: RunEventType.STEP_WAITING, question: report.question, outputs: scan.outputs };
    case ReportStatus.FAILED:
      return { type: RunEventType.STEP_FAILED, error: report.error, outputs: scan.outputs, at };
    case ReportStatus.COMPLETED:
      if (scan.issues.length > 0) {
        return {
          type: RunEventType.STEP_FAILED,
          error: scan.issues.join("; "),
          outputs: scan.outputs,
          at,
        };
      }
      return {
        type: RunEventType.STEP_COMPLETED,
        outputs: scan.outputs,
        ...(branch !== undefined ? { branch } : {}),
        at,
      };
  }
}
