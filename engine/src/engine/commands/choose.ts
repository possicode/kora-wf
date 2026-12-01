import { listWorkflows } from "../../definition/source.js";
import { type ChooseWorkflow, EngineAction, type EngineEnv } from "../../protocol/commands.js";

/** 列出全部可用工作流，供 agent 让用户挑选后 start。 */
export async function chooseWorkflow(env: EngineEnv): Promise<ChooseWorkflow> {
  return { action: EngineAction.CHOOSE_WORKFLOW, workflows: await listWorkflows(env.workflowDirs) };
}
