import { entryNode } from "../../definition/graph.ts";
import { resolveWorkflowParams } from "../../definition/params.ts";
import { loadWorkflow, writeWorkflowSnapshot } from "../../definition/source.ts";
import type { EngineEnv, RunProgress, StartInput } from "../../protocol/commands.ts";
import { EngineError, ErrorCode } from "../../protocol/errors.ts";
import { newRunId, runPaths } from "../../run/layout.ts";
import { initialState } from "../../run/apply.ts";
import { formatTimestamp } from "../../run/schema.ts";
import { startChecks } from "../../validation/scenarios.ts";
import { planDispatch } from "../dispatch.ts";
import { respond } from "../respond.ts";
import { type Run, persist } from "../run.ts";

/** 新开一个 run：加载并按 startChecks 校验工作流、解析标题与参数、写快照，然后派发入口节点。 */
export async function startRun(env: EngineEnv, input: StartInput): Promise<RunProgress> {
  const title = runTitle(input.title);
  const { workflow } = await loadWorkflow(
    env.workflowDir,
    input.workflow,
    startChecks({
      name: input.workflow,
      skillExists: env.skillExists,
      resolveExternalSkill: env.resolveExternalSkill,
    }),
  );
  const params = resolveWorkflowParams(workflow, input.params);

  const now = new Date();
  const at = formatTimestamp(now);
  const runId = newRunId(workflow.id, now);
  const run: Run = {
    paths: runPaths(env.dataDir, runId),
    workflow,
    state: initialState({
      runId,
      title,
      workflowId: workflow.id,
      workspaceRoot: env.workspaceRoot,
      params,
      at,
    }),
  };

  const plan = await planDispatch(run, entryNode(workflow), at, {
    resolveExternalSkill: env.resolveExternalSkill,
  });
  await writeWorkflowSnapshot(run.paths.workflowFile, workflow);
  await persist(run, plan.events, plan.step);
  return respond(run);
}

function runTitle(value: string): string {
  const title = value.trim();
  if (!title) throw new EngineError(ErrorCode.INVALID_INPUT, "Run title must not be empty");
  if (/[\r\n]/.test(title)) {
    throw new EngineError(ErrorCode.INVALID_INPUT, "Run title must be a single line");
  }
  return title;
}
