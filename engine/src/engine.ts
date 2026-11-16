import { existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { collectArtifacts } from "./artifacts.js";
import { createRunState, runDirectory, saveRunState } from "./state.js";
import {
  type ArtifactState,
  type EngineResult,
  type NodeReport,
  type NodeRunState,
  type RunState,
  type Workflow,
  type WorkflowNode,
  nodeReportSchema,
  nodeReportStatuses,
} from "./types.js";
import {
  WORKFLOW_DIRECTORY_LABEL,
  downstreamNodes,
  listWorkflows,
  loadRunState,
  loadWorkflow,
  nodeState,
  parseWorkflowParams,
  resolveInputs,
  topologicalNodes,
} from "./workflow.js";

export interface StartOptions {
  workspaceRoot: string;
  skillRoot: string;
  workflowName: string;
  parameterTokens: string[];
}

export interface RunOptions {
  workspaceRoot: string;
  skillRoot: string;
  runId: string;
}

export interface AdvanceOptions extends RunOptions {
  status: string;
  summary: string;
  questions: string[];
}

export async function chooseWorkflow(skillRoot: string): Promise<EngineResult> {
  const workflows = await listWorkflows(skillRoot);
  if (workflows.length === 0) {
    throw new Error(`No workflows found under ${WORKFLOW_DIRECTORY_LABEL}/`);
  }

  return {
    action: "choose_workflow",
    workflows,
  };
}

export async function startRun(options: StartOptions): Promise<EngineResult> {
  const { workflow, digest } = await loadWorkflow(
    options.skillRoot,
    options.workflowName,
  );
  const params = parseWorkflowParams(workflow, options.parameterTokens);
  const state = createRunState(workflow, digest, params);
  const runDir = runDirectory(options.workspaceRoot, state.run_id);

  await mkdir(runDir, { recursive: true });
  await saveRunState(runDir, state);

  return prepareNext({ workflow, state, runDir, workspaceRoot: options.workspaceRoot });
}

export async function continueRun(options: RunOptions): Promise<EngineResult> {
  const { workflow, state, runDir } = await loadRun(options);

  if (state.status === "completed") {
    return finalResult(state);
  }

  const node = nodeToExecute(workflow, state);
  if (!node) {
    state.status = "completed";
    delete state.current;
    await saveRunState(runDir, state);
    return finalResult(state);
  }

  resetForRerun(workflow, node, state);
  await saveRunState(runDir, state);

  return prepareNode({
    workflow,
    node,
    state,
    runDir,
    workspaceRoot: options.workspaceRoot,
  });
}

function nodeToExecute(workflow: Workflow, state: RunState): WorkflowNode | undefined {
  if (state.current) {
    const node = workflow.nodes.find((candidate) => candidate.id === state.current?.node);
    if (!node) throw new Error(`Run state has no node: ${state.current.node}`);
    return node;
  }

  return firstPendingNode(workflow, state);
}

function resetForRerun(workflow: Workflow, node: WorkflowNode, state: RunState): void {
  for (const candidate of [node, ...downstreamNodes(workflow, node.id)]) {
    const current = nodeState(state, candidate.id);
    current.status = "pending";
    current.outputs = {};
    delete current.error;
    delete current.started_at;
    delete current.finished_at;
  }

  state.status = "running";
  state.current = { node: node.id, status: "running", summary: "", questions: [] };
}

export async function advanceRun(options: AdvanceOptions): Promise<EngineResult> {
  const { workflow, state, runDir } = await loadRun(options);

  if (state.status === "completed" || state.status === "failed") {
    return finalResult(state);
  }

  const nodeId = state.current?.node;
  if (!nodeId) throw new Error(`Run "${state.run_id}" has no node in progress`);
  const node = workflow.nodes.find((candidate) => candidate.id === nodeId);
  if (!node) throw new Error(`Unknown node: ${nodeId}`);

  const report = parseReport(options, nodeId);
  state.current = { node: nodeId, ...report };

  const completed = await completeNode({ node, report, state, runDir });
  if (completed) return completed;

  return prepareNext({ workflow, state, runDir, workspaceRoot: options.workspaceRoot });
}

function parseReport(options: AdvanceOptions, nodeId: string): NodeReport {
  if (!(nodeReportStatuses as readonly string[]).includes(options.status)) {
    throw new Error(
      `Invalid report status "${options.status}"; use one of ${nodeReportStatuses.join(", ")}`,
    );
  }

  const report = nodeReportSchema.parse({
    status: options.status,
    summary: options.summary,
    questions: options.questions,
  });
  if (report.status === "waiting" && report.questions.length === 0) {
    throw new Error(`Node "${nodeId}" cannot report "waiting" without questions`);
  }
  if (report.status === "failed" && report.summary.trim() === "") {
    throw new Error(`Node "${nodeId}" cannot report "failed" without a summary`);
  }

  return report;
}

async function loadRun(
  options: RunOptions,
): Promise<{ workflow: Workflow; state: RunState; runDir: string }> {
  const runDir = runDirectory(options.workspaceRoot, options.runId);
  if (!existsSync(path.join(runDir, "run.json"))) {
    throw new Error(`Run not found: ${options.runId}`);
  }
  const state = await loadRunState(runDir);
  const { workflow, digest } = await loadWorkflow(
    options.skillRoot,
    state.workflow_id,
  );
  if (state.workflow_version !== digest) {
    throw new Error(
      `Workflow "${WORKFLOW_DIRECTORY_LABEL}/${state.workflow_id}.yaml" has changed since run ${state.run_id} started; start a new run`,
    );
  }
  return { workflow, state, runDir };
}

interface PrepareNextOptions {
  workspaceRoot: string;
  workflow: Workflow;
  state: RunState;
  runDir: string;
}

async function prepareNext(options: PrepareNextOptions): Promise<EngineResult> {
  const { workflow, state, runDir, workspaceRoot } = options;

  const node = firstPendingNode(workflow, state);
  if (!node) {
    state.status = "completed";
    delete state.current;
    await saveRunState(runDir, state);
    return finalResult(state);
  }

  return prepareNode({ workflow, node, state, runDir, workspaceRoot });
}

function firstPendingNode(workflow: Workflow, state: RunState): WorkflowNode | undefined {
  return topologicalNodes(workflow).find((node) => {
    const current = nodeState(state, node.id);
    if (current.status !== "pending") return false;
    return node.needs.every((dependency) => nodeState(state, dependency).status === "completed");
  });
}

interface PrepareOptions {
  workspaceRoot: string;
  workflow: Workflow;
  node: WorkflowNode;
  state: RunState;
  runDir: string;
}

async function prepareNode(options: PrepareOptions): Promise<EngineResult> {
  const { workflow, node, state, runDir, workspaceRoot } = options;
  const current = nodeState(state, node.id);
  const nodeDir = path.join(runDir, "nodes", node.id);
  const outputDir = path.join(nodeDir, "output");
  const contextPath = path.join(nodeDir, "context.yaml");
  await rm(nodeDir, { recursive: true, force: true });
  await mkdir(outputDir, { recursive: true });

  const inputs = resolveInputs(node.inputs, state, runDir);
  await writeFile(
    contextPath,
    YAML.stringify({
      run_id: state.run_id,
      workflow: workflow.id,
      workflow_description: workflow.description,
      node: {
        id: node.id,
        name: node.name,
        skill: node.skill,
      },
      workspace_root: workspaceRoot,
      output_directory: outputDir,
      inputs,
      outputs: node.outputs,
    }),
    "utf8",
  );

  state.status = "running";
  state.current = { node: node.id, status: "running", summary: "", questions: [] };
  current.status = "running";
  current.attempt += 1;
  current.started_at = new Date().toISOString();
  delete current.error;
  delete current.finished_at;
  await saveRunState(runDir, state);

  return {
    action: "execute_node",
    run_id: state.run_id,
    node_id: node.id,
    skill: node.skill,
    attempt: current.attempt,
    context_path: contextPath,
    output_directory: outputDir,
  };
}

interface CompleteOptions {
  node: WorkflowNode;
  report: NodeReport;
  state: RunState;
  runDir: string;
}

async function completeNode(options: CompleteOptions): Promise<EngineResult | undefined> {
  const { node, report, state, runDir } = options;
  const current = nodeState(state, node.id);
  const outputDir = path.join(runDir, "nodes", node.id, "output");

  if (report.status === "waiting") {
    current.status = "waiting";
    current.outputs = await collectArtifacts(outputDir, node.outputs, {
      allowMissing: true,
    });
    state.status = "waiting";
    recordNodeRound(current, "waiting", report);
    await saveRunState(runDir, state);
    return waitingResult(state, node.id);
  }

  let failure = report.status === "failed" ? report.summary || "Node reported failure" : undefined;
  if (!failure) {
    try {
      current.outputs = await collectArtifacts(outputDir, node.outputs);
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }
  }

  if (failure) {
    current.status = "failed";
    current.error = failure;
    current.outputs = await collectArtifacts(outputDir, node.outputs, {
      allowMissing: true,
    });
    current.finished_at = new Date().toISOString();
    state.status = "failed";
    recordNodeRound(current, "failed", report);
    await saveRunState(runDir, state);
    return {
      action: "report_failure",
      run_id: state.run_id,
      node_id: node.id,
      error: failure,
      outputs: aggregateOutputs(state),
    };
  }

  current.status = "completed";
  current.finished_at = new Date().toISOString();
  recordNodeRound(current, "completed", report);
  delete state.current;
  await saveRunState(runDir, state);
  return undefined;
}

function recordNodeRound(
  current: NodeRunState,
  status: "waiting" | "completed" | "failed",
  report: NodeReport,
): void {
  current.rounds.push({
    attempt: current.attempt,
    round: current.rounds.length + 1,
    status,
    summary: report.summary,
    questions: report.questions,
    outputs: current.outputs,
    ...(current.error ? { error: current.error } : {}),
    recorded_at: new Date().toISOString(),
  });
}

function waitingResult(state: RunState, nodeId: string): EngineResult {
  return {
    action: "request_input",
    run_id: state.run_id,
    node_id: nodeId,
    summary: state.current?.summary ?? "",
    questions: state.current?.questions ?? [],
    outputs: aggregateOutputs(state),
  };
}

function finalResult(state: RunState): EngineResult {
  if (state.status === "failed") {
    const failed = Object.entries(state.nodes).find(([, value]) => value.status === "failed");
    return {
      action: "report_failure",
      run_id: state.run_id,
      ...(failed ? { node_id: failed[0] } : {}),
      error: failed?.[1].error ?? "Workflow failed",
      outputs: aggregateOutputs(state),
    };
  }

  const lastSummary = Object.values(state.nodes)
    .filter((node) => node.status === "completed")
    .map((node) => node.rounds.at(-1)?.summary)
    .filter((summary): summary is string => Boolean(summary))
    .at(-1);
  return {
    action: "report_success",
    run_id: state.run_id,
    summary: lastSummary ?? "Workflow completed",
    outputs: aggregateOutputs(state),
  };
}

function aggregateOutputs(state: RunState): Record<string, ArtifactState> {
  return Object.fromEntries(
    Object.entries(state.nodes).flatMap(([nodeId, node]) =>
      Object.entries(node.outputs).map(([name, artifact]) => [
        `${nodeId}.${name}`,
        artifact,
      ]),
    ),
  );
}
