import { readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { collectArtifacts } from "./artifacts.js";
import {
  type NodeRunner,
  type NodeExecutionRequest,
  CodexNodeRunner,
} from "./codex.js";
import { appendAnswer, appendRunEvent, createRunState, saveRunState } from "./state.js";
import type { ArtifactState, EngineResult, RunState, Workflow, WorkflowNode } from "./types.js";
import {
  loadRunState,
  loadWorkflow,
  nodeState,
  parseWorkflowParams,
  resolveInputs,
  sha256,
  topologicalNodes,
} from "./workflow.js";
import { runDirectory } from "./state.js";

export interface EngineOptions {
  projectRoot: string;
  workflowName: string;
  parameterTokens: string[];
  runId?: string;
  replyFile?: string;
  runner?: NodeRunner;
}

export interface PlannedNode {
  id: string;
  skill: string;
  mode: "interactive" | "auto";
  needs: string[];
}

export async function planWorkflow(
  projectRoot: string,
  workflowName: string,
  parameterTokens: string[],
): Promise<{ workflow: string; params: Record<string, unknown>; nodes: PlannedNode[] }> {
  const { workflow } = await loadWorkflow(projectRoot, workflowName);
  const params = parseWorkflowParams(workflow, parameterTokens);
  return {
    workflow: workflow.id,
    params,
    nodes: topologicalNodes(workflow).map((node) => ({
      id: node.id,
      skill: node.skill,
      mode: node.mode,
      needs: node.needs,
    })),
  };
}

export async function runWorkflow(options: EngineOptions): Promise<EngineResult> {
  const { workflow, digest } = await loadWorkflow(options.projectRoot, options.workflowName);
  const runner = options.runner ?? new CodexNodeRunner();
  const schemaPath = path.join(
    options.projectRoot,
    ".agents",
    "skills",
    "workflow",
    "schemas",
    "node-result.schema.json",
  );

  let state: RunState;
  let runDir: string;
  let reply: string | undefined;

  if (options.runId) {
    runDir = runDirectory(options.projectRoot, options.runId);
    state = await loadRunState(runDir);
    if (state.workflow_id !== workflow.id) {
      throw new Error(`Run "${state.run_id}" belongs to workflow "${state.workflow_id}"`);
    }
    if (options.replyFile) {
      reply = (await readFile(path.resolve(options.replyFile), "utf8")).trim();
      if (!reply) throw new Error("The reply file is empty");
    }
  } else {
    const params = parseWorkflowParams(workflow, options.parameterTokens);
    state = createRunState(workflow, digest, params);
    runDir = runDirectory(options.projectRoot, state.run_id);
    await mkdir(runDir, { recursive: true });
    await saveRunState(runDir, state);
    await appendRunEvent(runDir, { type: "run.started", workflow: workflow.id });
  }

  if (state.status === "succeeded" || state.status === "failed") {
    return finalResult(state);
  }

  if (state.status === "waiting_input") {
    const waitingNodeId = state.current_node;
    if (!waitingNodeId) throw new Error(`Run "${state.run_id}" is waiting without a current node`);
    if (!reply) return waitingResult(state, waitingNodeId);
    const waitingNode = workflow.nodes.find((node) => node.id === waitingNodeId);
    if (!waitingNode) throw new Error(`Unknown waiting node: ${waitingNodeId}`);
    await appendAnswer(runDir, waitingNodeId, reply);
    const continued = await executeNode({
      workflow,
      node: waitingNode,
      state,
      runDir,
      runner,
      schemaPath,
      projectRoot: options.projectRoot,
      reply,
    });
    if (continued) return continued;
  }

  while (state.status === "running") {
    const next = nextPendingNode(workflow, state);
    if (!next) {
      state.status = "succeeded";
      delete state.current_node;
      await saveRunState(runDir, state);
      await appendRunEvent(runDir, { type: "run.succeeded" });
      return finalResult(state);
    }

    const result = await executeNode({
      workflow,
      node: next,
      state,
      runDir,
      runner,
      schemaPath,
      projectRoot: options.projectRoot,
    });
    if (result) return result;
    await saveRunState(runDir, state);
  }

  return finalResult(state);
}

function nextPendingNode(workflow: Workflow, state: RunState): WorkflowNode | undefined {
  return topologicalNodes(workflow).find((node) => {
    const current = nodeState(state, node.id);
    if (current.status !== "pending") return false;
    return node.needs.every((dependency) => nodeState(state, dependency).status === "succeeded");
  });
}

interface ExecuteNodeOptions {
  projectRoot: string;
  workflow: Workflow;
  node: WorkflowNode;
  state: RunState;
  runDir: string;
  runner: NodeRunner;
  schemaPath: string;
  reply?: string;
}

async function executeNode(options: ExecuteNodeOptions): Promise<EngineResult | undefined> {
  const { workflow, node, state, runDir, runner, schemaPath, reply } = options;
  const current = nodeState(state, node.id);
  const nodeDir = path.join(runDir, "nodes", node.id);
  const outputDir = path.join(nodeDir, "output");
  await mkdir(outputDir, { recursive: true });

  const inputs = resolveInputs(node.inputs, workflow, state, runDir);
  const inputDigest = sha256(JSON.stringify(inputs));
  const contextPath = path.join(nodeDir, "context.yaml");
  await writeFile(
    contextPath,
    YAML.stringify({
      workflow: workflow.id,
      workflow_description: workflow.description,
      node: {
        id: node.id,
        name: node.name,
        skill: node.skill,
        mode: node.mode,
      },
      project_root: options.projectRoot,
      output_directory: outputDir,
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
  current.input_digest = inputDigest;
  current.started_at = new Date().toISOString();
  current.questions = [];
  delete current.error;
  await saveRunState(runDir, state);
  await appendRunEvent(runDir, {
    type: "node.started",
    node: node.id,
    attempt: current.attempt,
  });

  const prompt = buildNodePrompt({
    workflow,
    node,
    contextPath,
    outputDir,
    ...(reply ? { reply } : {}),
  });

  try {
    const request: NodeExecutionRequest = {
      projectRoot: options.projectRoot,
      nodeId: node.id,
      nodeDir,
      prompt,
      schemaPath,
      ...(current.thread_id ? { threadId: current.thread_id } : {}),
    };
    const response = await runner.run(request);
    current.thread_id = response.threadId;
    current.summary = response.result.summary;
    current.finished_at = new Date().toISOString();

    if (response.result.status === "needs_input") {
      if (response.result.questions.length === 0) {
        throw new Error(`Node "${node.id}" requested input without providing questions`);
      }
      current.status = "waiting_input";
      current.questions = response.result.questions;
      current.outputs = await collectArtifacts(outputDir, node.outputs, {
        allowMissing: true,
      });
      state.status = "waiting_input";
      await saveRunState(runDir, state);
      await appendRunEvent(runDir, {
        type: "node.waiting_input",
        node: node.id,
        questions: current.questions,
      });
      return waitingResult(state, node.id);
    }

    if (response.result.status === "failed") {
      current.status = "failed";
      current.error = response.result.summary || "Node reported failure";
      current.outputs = await collectArtifacts(outputDir, node.outputs, {
        allowMissing: true,
      });
      state.status = "failed";
      await saveRunState(runDir, state);
      await appendRunEvent(runDir, {
        type: "node.failed",
        node: node.id,
        error: current.error,
      });
      return {
        status: "failed",
        run_id: state.run_id,
        node_id: node.id,
        error: current.error,
        outputs: aggregateOutputs(state),
      };
    }

    current.outputs = await collectArtifacts(outputDir, node.outputs);
    current.status = "succeeded";
    delete state.current_node;
    await saveRunState(runDir, state);
    await appendRunEvent(runDir, {
      type: "node.succeeded",
      node: node.id,
      outputs: current.outputs,
    });
    return undefined;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    current.status = "failed";
    current.error = message;
    current.outputs = await collectArtifacts(outputDir, node.outputs, {
      allowMissing: true,
    });
    current.finished_at = new Date().toISOString();
    state.status = "failed";
    await saveRunState(runDir, state);
    await appendRunEvent(runDir, {
      type: "node.failed",
      node: node.id,
      error: message,
    });
    return {
      status: "failed",
      run_id: state.run_id,
      node_id: node.id,
      error: message,
      outputs: aggregateOutputs(state),
    };
  }
}

function buildNodePrompt(options: {
  workflow: Workflow;
  node: WorkflowNode;
  contextPath: string;
  outputDir: string;
  reply?: string;
}): string {
  const { workflow, node, contextPath, outputDir, reply } = options;
  return [
    `使用 $${node.skill} skill 执行且仅执行当前工作流节点。`,
    "",
    `工作流：${workflow.id}`,
    `节点：${node.id}`,
    `模式：${node.mode}`,
    `上下文文件：${contextPath}`,
    `输出目录：${outputDir}`,
    "",
    "开始前读取上下文文件和全部输入文件。",
    `只在 ${outputDir} 中写入上下文声明的节点产物。`,
    "不要执行后续工作流节点。",
    "需要用户输入时，保留已经完成的产物，并返回 status: needs_input 和简洁的问题。",
    "节点成功时，先确认全部必需产物存在，再返回 status: succeeded。",
    ...(reply
      ? ["", "用户对上一轮问题的回答如下：", reply]
      : []),
  ].join("\n");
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
