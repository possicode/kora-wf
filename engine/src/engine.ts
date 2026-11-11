import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { collectArtifacts } from "./artifacts.js";
import { createRunState, saveRunState } from "./state.js";
import {
  type ArtifactState,
  type EngineResult,
  type NodeResult,
  type RunState,
  type Workflow,
  type WorkflowNode,
  nodeResultSchema,
} from "./types.js";
import {
  downstreamNodes,
  listWorkflows,
  loadRunState,
  loadWorkflow,
  nodeState,
  parseWorkflowParams,
  resolveInputs,
  topologicalNodes,
} from "./workflow.js";
import { runDirectory } from "./state.js";

export interface StartOptions {
  projectRoot: string;
  workflowName: string;
  parameterTokens: string[];
}

export interface RunOptions {
  projectRoot: string;
  runId: string;
}

export async function chooseWorkflow(projectRoot: string): Promise<EngineResult> {
  const workflows = await listWorkflows(projectRoot);
  if (workflows.length === 0) {
    throw new Error("No workflows found under workflows/");
  }

  return {
    status: "choose_workflow",
    workflows: workflows.map((workflow) => ({
      id: workflow.id,
      params: workflow.params,
      ...(workflow.description ? { description: workflow.description } : {}),
    })),
  };
}

export async function startRun(options: StartOptions): Promise<EngineResult> {
  const { workflow, digest } = await loadWorkflow(options.projectRoot, options.workflowName);
  const params = parseWorkflowParams(workflow, options.parameterTokens);
  const state = createRunState(workflow, digest, params);
  const runDir = runDirectory(options.projectRoot, state.run_id);

  await mkdir(runDir, { recursive: true });
  await saveRunState(runDir, state);

  return prepareNext({ workflow, state, runDir, projectRoot: options.projectRoot });
}

export async function continueRun(options: RunOptions): Promise<EngineResult> {
  const { workflow, state, runDir } = await loadRun(options);

  if (state.status === "succeeded") {
    return finalResult(state);
  }

  const node = nodeToExecute(workflow, state);
  if (!node) {
    state.status = "succeeded";
    delete state.current_node;
    await saveRunState(runDir, state);
    return finalResult(state);
  }

  resetForRerun(workflow, node, state);
  await saveRunState(runDir, state);

  return prepareNode({ workflow, node, state, runDir, projectRoot: options.projectRoot });
}

function nodeToExecute(workflow: Workflow, state: RunState): WorkflowNode | undefined {
  if (state.current_node) {
    const node = workflow.nodes.find((candidate) => candidate.id === state.current_node);
    if (!node) throw new Error(`Run state has no node: ${state.current_node}`);
    return node;
  }

  const failedId = Object.entries(state.nodes).find(
    ([, value]) => value.status === "failed",
  )?.[0];
  if (failedId) {
    return workflow.nodes.find((candidate) => candidate.id === failedId);
  }

  return firstPendingNode(workflow, state);
}

function resetForRerun(workflow: Workflow, node: WorkflowNode, state: RunState): void {
  for (const candidate of [node, ...downstreamNodes(workflow, node.id)]) {
    const current = nodeState(state, candidate.id);
    current.status = "pending";
    current.outputs = {};
    current.questions = [];
    delete current.summary;
    delete current.error;
    delete current.started_at;
    delete current.finished_at;
  }

  state.status = "running";
  state.current_node = node.id;
}

export async function advanceRun(options: RunOptions): Promise<EngineResult> {
  const { workflow, state, runDir } = await loadRun(options);

  if (state.status === "succeeded" || state.status === "failed") {
    return finalResult(state);
  }

  const nodeId = state.current_node;
  if (!nodeId) throw new Error(`Run "${state.run_id}" has no node in progress`);
  const node = workflow.nodes.find((candidate) => candidate.id === nodeId);
  if (!node) throw new Error(`Unknown node: ${nodeId}`);

  const completed = await completeNode({ node, state, runDir });
  if (completed) return completed;

  return prepareNext({ workflow, state, runDir, projectRoot: options.projectRoot });
}

async function loadRun(
  options: RunOptions,
): Promise<{ workflow: Workflow; state: RunState; runDir: string }> {
  const runDir = runDirectory(options.projectRoot, options.runId);
  if (!existsSync(path.join(runDir, "run.json"))) {
    throw new Error(`Run not found: ${options.runId}`);
  }
  const state = await loadRunState(runDir);
  const { workflow } = await loadWorkflow(options.projectRoot, state.workflow_id);
  return { workflow, state, runDir };
}

interface PrepareNextOptions {
  projectRoot: string;
  workflow: Workflow;
  state: RunState;
  runDir: string;
}

async function prepareNext(options: PrepareNextOptions): Promise<EngineResult> {
  const { workflow, state, runDir, projectRoot } = options;

  if (state.status === "succeeded" || state.status === "failed") {
    return finalResult(state);
  }

  if (state.current_node) {
    const node = workflow.nodes.find((candidate) => candidate.id === state.current_node);
    if (!node) throw new Error(`Run state has no node: ${state.current_node}`);
    const current = nodeState(state, node.id);
    if (state.status === "waiting_input" || current.status === "running") {
      return prepareNode({ workflow, node, state, runDir, projectRoot });
    }
  }

  const node = firstPendingNode(workflow, state);
  if (!node) {
    state.status = "succeeded";
    delete state.current_node;
    await saveRunState(runDir, state);
    return finalResult(state);
  }

  return prepareNode({ workflow, node, state, runDir, projectRoot });
}

function firstPendingNode(workflow: Workflow, state: RunState): WorkflowNode | undefined {
  return topologicalNodes(workflow).find((node) => {
    const current = nodeState(state, node.id);
    if (current.status !== "pending") return false;
    return node.needs.every((dependency) => nodeState(state, dependency).status === "succeeded");
  });
}

interface PrepareOptions {
  projectRoot: string;
  workflow: Workflow;
  node: WorkflowNode;
  state: RunState;
  runDir: string;
}

async function prepareNode(options: PrepareOptions): Promise<EngineResult> {
  const { workflow, node, state, runDir, projectRoot } = options;
  const current = nodeState(state, node.id);
  const nodeDir = path.join(runDir, "nodes", node.id);
  const outputDir = path.join(nodeDir, "output");
  const contextPath = path.join(nodeDir, "context.yaml");
  const resultPath = path.join(nodeDir, "result.json");
  await mkdir(outputDir, { recursive: true });
  await rm(resultPath, { force: true });

  const inputs = resolveInputs(node.inputs, workflow, state, runDir);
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
      project_root: projectRoot,
      output_directory: outputDir,
      result_file: resultPath,
      inputs,
      outputs: node.outputs,
      stack: workflow.stack,
    }),
    "utf8",
  );

  state.status = "running";
  state.current_node = node.id;
  current.status = "running";
  current.attempt += 1;
  current.started_at = new Date().toISOString();
  current.questions = [];
  delete current.error;
  delete current.finished_at;
  await saveRunState(runDir, state);

  return {
    status: "ready",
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
  state: RunState;
  runDir: string;
}

async function completeNode(options: CompleteOptions): Promise<EngineResult | undefined> {
  const { node, state, runDir } = options;
  const current = nodeState(state, node.id);
  const nodeDir = path.join(runDir, "nodes", node.id);
  const outputDir = path.join(nodeDir, "output");
  const resultPath = path.join(nodeDir, "result.json");

  const result = await readNodeResult(resultPath, node.id);
  current.summary = result.summary;
  current.finished_at = new Date().toISOString();

  if (result.status === "needs_input") {
    if (result.questions.length === 0) {
      throw new Error(`Node "${node.id}" requested input without providing questions`);
    }
    current.status = "waiting_input";
    current.questions = result.questions;
    current.outputs = await collectArtifacts(outputDir, node.outputs, {
      allowMissing: true,
    });
    state.status = "waiting_input";
    await saveRunState(runDir, state);
    return waitingResult(state, node.id);
  }

  if (result.status === "failed") {
    current.status = "failed";
    current.error = result.summary || "Node reported failure";
    current.outputs = await collectArtifacts(outputDir, node.outputs, {
      allowMissing: true,
    });
    state.status = "failed";
    await saveRunState(runDir, state);
    return {
      status: "failed",
      run_id: state.run_id,
      node_id: node.id,
      error: current.error,
      outputs: aggregateOutputs(state),
    };
  }

  try {
    current.outputs = await collectArtifacts(outputDir, node.outputs);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    current.status = "failed";
    current.error = message;
    current.outputs = await collectArtifacts(outputDir, node.outputs, {
      allowMissing: true,
    });
    state.status = "failed";
    await saveRunState(runDir, state);
    return {
      status: "failed",
      run_id: state.run_id,
      node_id: node.id,
      error: message,
      outputs: aggregateOutputs(state),
    };
  }

  current.status = "succeeded";
  delete state.current_node;
  await saveRunState(runDir, state);
  return undefined;
}

async function readNodeResult(resultPath: string, nodeId: string): Promise<NodeResult> {
  let text: string;
  try {
    text = await readFile(resultPath, "utf8");
  } catch {
    throw new Error(`Node "${nodeId}" has no result file at ${resultPath}`);
  }

  try {
    return nodeResultSchema.parse(JSON.parse(text));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Node "${nodeId}" has an invalid result file: ${message}`);
  }
}

function waitingResult(state: RunState, nodeId: string): EngineResult {
  const current = nodeState(state, nodeId);
  return {
    status: "needs_input",
    run_id: state.run_id,
    node_id: nodeId,
    summary: current.summary ?? "",
    questions: current.questions,
    outputs: aggregateOutputs(state),
  };
}

function finalResult(state: RunState): EngineResult {
  if (state.status === "failed") {
    const failed = Object.entries(state.nodes).find(([, value]) => value.status === "failed");
    return {
      status: "failed",
      run_id: state.run_id,
      ...(failed ? { node_id: failed[0] } : {}),
      error: failed?.[1].error ?? "Workflow failed",
      outputs: aggregateOutputs(state),
    };
  }

  const lastSummary = Object.values(state.nodes)
    .filter((node) => node.status === "succeeded")
    .at(-1)?.summary;
  return {
    status: "succeeded",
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
