import { entryNode } from "../../definition/graph.js";
import { resolveWorkflowParams } from "../../definition/params.js";
import type { Workflow } from "../../definition/schema.js";
import { loadWorkflow, writeWorkflowSnapshot } from "../../definition/source.js";
import type { EngineEnv, RunProgress, StartInput } from "../../protocol/commands.js";
import { EngineError, ErrorCode } from "../../protocol/errors.js";
import { newRunId, runPaths } from "../../run/layout.js";
import { initialState } from "../../run/apply.js";
import { formatTimestamp } from "../../run/schema.js";
import { planDispatch } from "../dispatch.js";
import { respond } from "../respond.js";
import { type Run, persist } from "../run.js";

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
