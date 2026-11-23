import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { collectArtifacts } from "../artifacts.js";
import { nodeState, saveRunState } from "../state.js";
import {
  type EngineResult,
  type NodeReport,
  type RunState,
  type Workflow,
  type WorkflowNode,
  nodeContextSchema,
} from "../types.js";
import { resolveInputs } from "../workflow/inputs.js";
import {
  aggregateOutputs,
  finalResult,
  waitingResult,
} from "./results.js";
import {
  assertWorkflowSettled,
  entryNode,
  nextNodeAfter,
  skipUnselectedBranches,
} from "./scheduling.js";
import { commitTransition } from "./transition.js";

interface PrepareNextOptions {
  workspaceRoot: string;
  workflow: Workflow;
  state: RunState;
  runDir: string;
  /** 刚完成并需要解析后继的节点；start 没有完成节点，因此缺省。 */
  completedNode?: WorkflowNode;
}

/** start 准备唯一入口；advance 从刚完成的节点准备直接后继。 */
export async function prepareNext(options: PrepareNextOptions): Promise<EngineResult> {
  const { workflow, state, runDir, workspaceRoot, completedNode } = options;
  const node = completedNode
    ? nextNodeAfter(workflow, state, completedNode)
    : entryNode(workflow);
  if (!node) {
    assertWorkflowSettled(workflow, state);
    await commitTransition(runDir, state, { status: "completed" });
    return finalResult(state);
  }

  return prepareNode({ workflow, node, state, runDir, workspaceRoot });
}

interface PrepareOptions {
  workspaceRoot: string;
  workflow: Workflow;
  node: WorkflowNode;
  state: RunState;
  runDir: string;
  keepArtifacts?: boolean;
}

/**
 * 准备一个节点执行：清理/创建输出目录，解析依赖产物为绝对路径写进 context.yaml，
 * 递增 revision 并落盘，最后把执行所需信息交给 agent。
 */
export async function prepareNode(options: PrepareOptions): Promise<EngineResult> {
  const { workflow, node, state, runDir, workspaceRoot, keepArtifacts } = options;
  const current = nodeState(state, node.id);
  const nodeDir = path.join(runDir, "nodes", node.id);
  const outputDir = path.join(nodeDir, "output");
  const contextPath = path.join(nodeDir, "context.yaml");
  if (!keepArtifacts) {
    await rm(nodeDir, { recursive: true, force: true });
    current.outputs = {};
  }
  await mkdir(outputDir, { recursive: true });

  const inputs = resolveInputs(node.inputs, state);
  const context = nodeContextSchema.parse({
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
    branches: node.branch ? Object.keys(node.branch) : [],
  });
  await writeFile(
    contextPath,
    YAML.stringify(context),
    "utf8",
  );

  current.status = "running";
  current.attempt += 1;
  current.started_at = new Date().toISOString();
  delete current.finished_at;
  delete current.question;
  delete current.error;
  delete current.branch;
  await commitTransition(runDir, state, {
    status: "running",
    currentNodeId: node.id,
    bumpRevision: true,
  });

  return {
    action: "execute_node",
    run_id: state.run_id,
    node_id: node.id,
    skill: node.skill,
    revision: state.revision,
    context_path: contextPath,
    output_directory: outputDir,
  };
}

interface CompleteOptions {
  workflow: Workflow;
  node: WorkflowNode;
  report: NodeReport;
  state: RunState;
  runDir: string;
}

/**
 * 根据节点上报决定状态迁移：waiting 暂停等输入；failed 或产物缺失则整条 run 失败；
 * 否则标记 completed 并交给上层继续调度。
 */
export async function completeNode(
  options: CompleteOptions,
): Promise<EngineResult | undefined> {
  const { workflow, node, report, state, runDir } = options;
  const current = nodeState(state, node.id);
  const outputDir = path.join(runDir, "nodes", node.id, "output");

  if (report.status === "waiting") {
    current.status = "waiting";
    current.question = report.question;
    delete current.error;
    delete current.branch;
    current.outputs = await collectArtifacts(outputDir, node.outputs, {
      allowMissing: true,
    });
    await commitTransition(runDir, state, {
      status: "waiting",
      currentNodeId: node.id,
      bumpRevision: true,
    });
    return waitingResult(state, node, runDir);
  }

  let failure = report.status === "failed" ? report.error : undefined;
  if (!failure) {
    try {
      current.outputs = await collectArtifacts(outputDir, node.outputs);
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }
  }

  if (failure) {
    current.status = "failed";
    current.finished_at = new Date().toISOString();
    delete current.question;
    delete current.branch;
    current.error = failure;
    current.outputs = await collectArtifacts(outputDir, node.outputs, {
      allowMissing: true,
    });
    await commitTransition(runDir, state, { status: "failed" });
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
  delete current.question;
  delete current.error;
  const selectedBranch = report.status === "completed" ? report.branch : undefined;
  if (selectedBranch) {
    current.branch = selectedBranch;
  } else {
    delete current.branch;
  }
  skipUnselectedBranches(workflow, state, node);
  // 先落盘节点结果，避免进程在此中断后重做整个节点；run 级交接由随后的
  // prepareNext 覆盖 current_node_id 完成，这里不置空。
  await saveRunState(runDir, state);
  return undefined;
}

/** 没有待执行节点时收尾：只要有任一节点失败，整个 run 记为 failed，否则 completed。 */
export async function settleTerminal(
  workflow: Workflow,
  state: RunState,
  runDir: string,
): Promise<EngineResult> {
  assertWorkflowSettled(workflow, state);
  const hasFailed = workflow.nodes.some(
    (node) => nodeState(state, node.id).status === "failed",
  );
  await commitTransition(runDir, state, {
    status: hasFailed ? "failed" : "completed",
  });
  return finalResult(state);
}

