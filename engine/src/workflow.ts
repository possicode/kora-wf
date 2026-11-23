/**
 * Workflow capabilities are grouped by responsibility under `workflow/`.
 * Keep this facade stable for engine modules and external consumers.
 */
export {
  WORKFLOW_DIRECTORY_LABEL,
  listWorkflows,
  loadWorkflow,
  workflowDirectory,
} from "./workflow/definition.js";
export {
  downstreamNodes,
  incomingEdges,
  successorEdges,
  topologicalNodes,
} from "./workflow/graph.js";
export { dataDependencies, resolveInputs } from "./workflow/inputs.js";
export { resolveWorkflowParams } from "./workflow/params.js";
export { loadRunState, nodeState } from "./state.js";
