import { entryNode } from "../../definition/graph.ts";
import { resolveWorkflowParams } from "../../definition/params.ts";
import type { Workflow } from "../../definition/schema.ts";
import { loadWorkflow, writeWorkflowSnapshot } from "../../definition/source.ts";
import type { EngineEnv, RunProgress, StartInput } from "../../protocol/commands.ts";
import { EngineError, ErrorCode } from "../../protocol/errors.ts";
import { newRunId, runPaths } from "../../run/layout.ts";
import { initialState } from "../../run/apply.ts";
import { formatTimestamp } from "../../run/schema.ts";
import { planDispatch } from "../dispatch.ts";
import { respond } from "../respond.ts";
import { type Run, persist } from "../run.ts";

/** 新开一个 run：加载工作流、解析参数、写快照，然后派发入口节点。 */
export async function startRun(env: EngineEnv, input: StartInput): Promise<RunProgress> {
  const { workflow } = await loadWorkflow(env.workflowDir, input.workflow);
  assertSkillsExist(env, workflow);
  const params = resolveWorkflowParams(workflow, input.params);

  const now = new Date();
  const at = formatTimestamp(now);
  const runId = newRunId(workflow.id, now);
  const run: Run = {
    paths: runPaths(env.dataDir, runId),
    workflow,
    state: initialState({
      runId,
      workflowId: workflow.id,
      workspaceRoot: env.workspaceRoot,
      params,
      at,
    }),
  };

  const plan = await planDispatch(run, entryNode(workflow), at);
  await writeWorkflowSnapshot(run.paths.workflowFile, workflow);
  await persist(run, plan.events, plan.step);
  return respond(run);
}

function assertSkillsExist(env: EngineEnv, workflow: Workflow): void {
  if (!env.skillExists) return;
  for (const node of workflow.nodes) {
    if (!env.skillExists(node.skill)) {
      throw new EngineError(
        ErrorCode.WORKFLOW_INVALID,
        `Node "${node.id}" references missing skill "${node.skill}"`,
      );
    }
  }
}
