import { existsSync } from "node:fs";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { collectArtifacts } from "./artifacts.js";
import { createRunState, runDirectory, saveRunState } from "./state.js";
import {
  type ArtifactState,
  type EngineResult,
  type NodeReport,
  type RunState,
  type Workflow,
  type WorkflowNode,
  nodeContextSchema,
  nodeReportStatuses,
} from "./types.js";
import {
  branchConvergenceDecisions,
  branchScopes,
  WORKFLOW_DIRECTORY_LABEL,
  downstreamNodes,
  listWorkflows,
  loadRunState,
  loadWorkflow,
  nodeState,
  resolveWorkflowParams,
  resolveInputs,
  topologicalNodes,
} from "./workflow.js";

/**
 * 引擎职责：节点内容由 agent 执行，引擎只负责节点顺序、run 状态持久化和产物校验。
 *
 * 一次 run 的主循环：
 * 1. `start` / `continue` / `rerun` 返回 `execute_node`，给出节点、revision、context.yaml 和输出目录；
 * 2. agent 执行完用 `advance` 上报结果；
 * 3. 引擎判定成功/失败/等待，再推进下一节点。
 *
 * 全部状态写在 `.workflow/runs/<run_id>/run.json`，revision 用于拒绝过期上报。
 */

export interface StartOptions {
  workspaceRoot: string;
  skillRoot: string;
  workflowName: string;
  params?: Record<string, unknown>;
}

export interface RunOptions {
  workspaceRoot: string;
  skillRoot: string;
  runId: string;
}

export interface AdvanceOptions extends RunOptions {
  status: string;
  error?: string | undefined;
  question?: string | undefined;
  node?: string | undefined;
  revision?: number | undefined;
  route?: string | undefined;
}

export interface RerunOptions extends RunOptions {
  node: string;
}

/** 列出所有可用工作流，供 agent 让用户挑选后再 start。 */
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

/**
 * 新开一个 run：加载并校验工作流、解析参数默认值、写入初始状态，
 * 然后直接推进到第一个可执行节点。
 */
export async function startRun(options: StartOptions): Promise<EngineResult> {
  const { workflow, digest } = await loadWorkflow(
    options.skillRoot,
    options.workflowName,
  );
  const params = resolveWorkflowParams(workflow, options.params);
  const state = createRunState(workflow, digest, params);
  const runDir = runDirectory(options.workspaceRoot, state.run_id);

  await mkdir(runDir, { recursive: true });
  await saveRunState(runDir, state);

  return prepareNext({ workflow, state, runDir, workspaceRoot: options.workspaceRoot });
}

/**
 * 继续一个已有 run：终态直接返回结论；等待中的节点重放问题；
 * 否则接着执行未完成的节点。
 */
export async function continueRun(options: RunOptions): Promise<EngineResult> {
  const { workflow, state, runDir } = await loadRun(options);

  if (state.status === "completed" || state.status === "failed") {
    return finalResult(state);
  }

  // 节点在等待用户输入时没有新状态可推进，原样重放问题（revision 不变）。
  if (
    state.current_node_id &&
    nodeState(state, state.current_node_id).status === "waiting"
  ) {
    return replayWaiting(workflow, state, runDir);
  }

  const node = nodeToExecute(workflow, state);
  if (!node) return settleTerminal(workflow, state, runDir);

  // 返回 execute_node 之前先核对历史产物，防止被手工删改后把失效路径交给下游节点。
  await assertRecordedArtifacts(state);

  return prepareNode({
    workflow,
    node,
    state,
    runDir,
    workspaceRoot: options.workspaceRoot,
    keepArtifacts: true,
  });
}

/**
 * 从指定节点重跑：保留上游结果，清除目标节点及全部下游节点的状态和产物。
 * 目标节点可以是任意生命周期状态；attempt 作为累计执行次数保留。
 */
export async function rerunRun(options: RerunOptions): Promise<EngineResult> {
  const { workflow, state, runDir } = await loadRun(options);
  const node = workflow.nodes.find((candidate) => candidate.id === options.node);
  if (!node) throw new Error(`Unknown node: ${options.node}`);

  if (nodeState(state, node.id).status === "skipped") {
    throw new Error(
      `Cannot rerun node "${node.id}" because it is outside the selected branch; rerun the branch decision node instead`,
    );
  }
  assertNodeCanRerun(workflow, state, node);

  const affected = [node, ...downstreamNodes(workflow, node.id)];
  const affectedIds = new Set(affected.map((candidate) => candidate.id));

  // 目标节点和下游即将被重新生成，旧产物缺失不阻止重跑；上游仍必须是完整可用的。
  await assertRecordedArtifacts(state, affectedIds);

  for (const candidate of affected) {
    const current = nodeState(state, candidate.id);
    current.status = "pending";
    current.outputs = {};
    delete current.started_at;
    delete current.finished_at;
    delete current.question;
    delete current.error;
    delete current.route;
    await rm(path.join(runDir, "nodes", candidate.id), {
      recursive: true,
      force: true,
    });
  }

  state.status = "running";
  delete state.current_node_id;

  return prepareNode({
    workflow,
    node,
    state,
    runDir,
    workspaceRoot: options.workspaceRoot,
    keepArtifacts: false,
  });
}

/**
 * 选出 continue 要执行的节点：优先沿用 run.json 中未完成的当前节点（保证中断后可续跑），
 * 否则按拓扑顺序取第一个依赖已满足的未完成节点。
 */
function nodeToExecute(workflow: Workflow, state: RunState): WorkflowNode | undefined {
  if (state.current_node_id) {
    const node = workflow.nodes.find(
      (candidate) => candidate.id === state.current_node_id,
    );
    if (!node) throw new Error(`Run state has no node: ${state.current_node_id}`);
    if (isUnfinished(state, node.id)) return node;
  }

  return nextExecutableNode(workflow, state);
}

/** completed / failed / skipped 视为已结束。 */
function isUnfinished(state: RunState, nodeId: string): boolean {
  const status = nodeState(state, nodeId).status;
  return status !== "completed" && status !== "failed" && status !== "skipped";
}

type NodeDisposition =
  | { kind: "execute" }
  | { kind: "wait" }
  | { kind: "skip" };

function ownScopeDisposition(
  workflow: Workflow,
  state: RunState,
  node: WorkflowNode,
): NodeDisposition {
  let unresolved = false;
  for (const scope of branchScopes(workflow).get(node.id) ?? []) {
    const decision = nodeState(state, scope.decision);
    const selectedRoute = decision.route;
    if (!selectedRoute) {
      if (decision.status === "skipped") {
        return { kind: "skip" };
      }
      unresolved = true;
      continue;
    }
    if (selectedRoute !== scope.route) {
      return { kind: "skip" };
    }
  }
  return unresolved ? { kind: "wait" } : { kind: "execute" };
}

function dependencyDisposition(
  workflow: Workflow,
  state: RunState,
  node: WorkflowNode,
): NodeDisposition {
  const nodeScopes = branchScopes(workflow);
  const convergenceDecisions = branchConvergenceDecisions(workflow, node.id);
  const plainDependencies: string[] = [];
  const branchGroups = new Map<string, Map<string, string[]>>();

  for (const dependencyId of node.needs) {
    const dependencyScopes = nodeScopes.get(dependencyId) ?? [];
    let grouped = false;
    for (const scope of dependencyScopes) {
      if (!convergenceDecisions.has(scope.decision)) continue;
      grouped = true;
      const byRoute = branchGroups.get(scope.decision) ?? new Map<string, string[]>();
      const dependencies = byRoute.get(scope.route) ?? [];
      dependencies.push(dependencyId);
      byRoute.set(scope.route, dependencies);
      branchGroups.set(scope.decision, byRoute);
    }
    if (!grouped) plainDependencies.push(dependencyId);
  }

  for (const dependencyId of plainDependencies) {
    const dependency = nodeState(state, dependencyId);
    if (dependency.status === "completed") continue;
    if (dependency.status === "skipped") {
      return { kind: "skip" };
    }
    return { kind: "wait" };
  }

  for (const [decisionId, byRoute] of branchGroups) {
    const decision = nodeState(state, decisionId);
    if (decision.status === "skipped") {
      return { kind: "skip" };
    }
    const selectedRoute = decision.route;
    if (!selectedRoute) return { kind: "wait" };

    const selectedDependencies = byRoute.get(selectedRoute) ?? [];
    if (selectedDependencies.length === 0) {
      return { kind: "skip" };
    }
    for (const dependencyId of selectedDependencies) {
      const dependency = nodeState(state, dependencyId);
      if (dependency.status === "completed") continue;
      if (dependency.status === "skipped") {
        throw new Error(
          `Dependency "${dependencyId}" is skipped although "${decisionId}" selected route "${selectedRoute}"`,
        );
      }
      return { kind: "wait" };
    }

    for (const [route, dependencies] of byRoute) {
      if (route === selectedRoute) continue;
      for (const dependencyId of dependencies) {
        const dependency = nodeState(state, dependencyId);
        if (dependency.status === "completed") {
          throw new Error(
            `Dependency "${dependencyId}" is completed although "${decisionId}" selected route "${selectedRoute}"`,
          );
        }
        if (dependency.status !== "skipped") {
          return { kind: "wait" };
        }
      }
    }
  }

  return { kind: "execute" };
}

function nodeDisposition(
  workflow: Workflow,
  state: RunState,
  node: WorkflowNode,
): NodeDisposition {
  const scopeDisposition = ownScopeDisposition(workflow, state, node);
  if (scopeDisposition.kind !== "execute") return scopeDisposition;
  return dependencyDisposition(workflow, state, node);
}

function markNodeSkipped(state: RunState, nodeId: string): void {
  const node = nodeState(state, nodeId);
  node.status = "skipped";
  node.outputs = {};
  delete node.started_at;
  delete node.finished_at;
  delete node.question;
  delete node.error;
  delete node.route;
}

function sweepSkippedNodes(workflow: Workflow, state: RunState): void {
  for (const node of topologicalNodes(workflow)) {
    if (nodeState(state, node.id).status !== "pending") continue;
    const disposition = nodeDisposition(workflow, state, node);
    if (disposition.kind === "skip") {
      markNodeSkipped(state, node.id);
    }
  }
}

/** 只选择可执行节点；分支跳过的状态传播由 sweepSkippedNodes 统一完成。 */
function nextExecutableNode(
  workflow: Workflow,
  state: RunState,
): WorkflowNode | undefined {
  for (const node of topologicalNodes(workflow)) {
    if (nodeState(state, node.id).status !== "pending") continue;
    const disposition = nodeDisposition(workflow, state, node);
    if (disposition.kind === "execute") return node;
  }
  return undefined;
}

function assertNodeCanRerun(
  workflow: Workflow,
  state: RunState,
  node: WorkflowNode,
): void {
  const scopeDisposition = ownScopeDisposition(workflow, state, node);
  if (scopeDisposition.kind === "skip") {
    throw new Error(
      `Cannot rerun node "${node.id}" because it is outside the selected branch`,
    );
  }
  const dependencies = dependencyDisposition(workflow, state, node);
  if (dependencies.kind === "skip") {
    throw new Error(
      `Cannot rerun node "${node.id}" because its branch dependencies are not active`,
    );
  }
  if (dependencies.kind === "wait") {
    const unmetDependencies = node.needs.filter((dependencyId) => {
      const status = nodeState(state, dependencyId).status;
      return status !== "completed" && status !== "skipped";
    });
    throw new Error(
      `Cannot rerun node "${node.id}" because dependencies are not completed: ${unmetDependencies.join(", ")}`,
    );
  }
}

/** 没有待执行节点时收尾：只要有任一节点失败，整个 run 记为 failed，否则 completed。 */
async function settleTerminal(
  workflow: Workflow,
  state: RunState,
  runDir: string,
): Promise<EngineResult> {
  const hasFailed = workflow.nodes.some(
    (node) => nodeState(state, node.id).status === "failed",
  );
  state.status = hasFailed ? "failed" : "completed";
  delete state.current_node_id;
  await saveRunState(runDir, state);
  return finalResult(state);
}

/**
 * 提交当前节点的执行结果：先校验上报合法且未过期，再按 completed/waiting/failed 落盘，
 * 节点完成则推进到下一个节点。
 */
export async function advanceRun(options: AdvanceOptions): Promise<EngineResult> {
  const { workflow, state, runDir } = await loadRun(options);

  if (state.status === "completed" || state.status === "failed") {
    return finalResult(state);
  }

  const nodeId = state.current_node_id;
  if (!nodeId) throw new Error(`Run "${state.run_id}" has no node in progress`);
  const node = workflow.nodes.find((candidate) => candidate.id === nodeId);
  if (!node) throw new Error(`Unknown node: ${nodeId}`);

  const report = parseReport(options, node);
  guardAgainstStaleReport(state, nodeId, options);

  const completed = await completeNode({
    workflow,
    node,
    report,
    state,
    runDir,
  });
  if (completed) return completed;

  return prepareNext({ workflow, state, runDir, workspaceRoot: options.workspaceRoot });
}

/** 校验上报内容，以及分支节点必须选择且只能选择一个已声明 route。 */
function parseReport(options: AdvanceOptions, node: WorkflowNode): NodeReport {
  if (!(nodeReportStatuses as readonly string[]).includes(options.status)) {
    throw new Error(
      `Invalid report status "${options.status}"; use one of ${nodeReportStatuses.join(", ")}`,
    );
  }

  if (options.status === "completed") {
    const route = options.route?.trim();
    const routes = node.routes ?? {};
    if (node.routes) {
      if (!route) {
        throw new Error(
          `Node "${node.id}" must report a route; use one of ${Object.keys(routes).join(", ")}`,
        );
      }
      if (!Object.hasOwn(routes, route)) {
        throw new Error(
          `Unknown route "${route}" for node "${node.id}"; use one of ${Object.keys(routes).join(", ")}`,
        );
      }
      return { status: "completed", route };
    }
    if (route) {
      throw new Error(`Node "${node.id}" does not declare routes`);
    }
    return { status: "completed" };
  }

  if (options.route !== undefined) {
    throw new Error(
      `Node "${node.id}" cannot report a route with status "${options.status}"`,
    );
  }

  if (options.status === "waiting") {
    const question = options.question?.trim() ?? "";
    if (question === "") {
      throw new Error(`Node "${node.id}" cannot report "waiting" without a question`);
    }
    return { status: "waiting", question };
  }

  const error = options.error ?? "";
  if (error.trim() === "") {
    throw new Error(`Node "${node.id}" cannot report "failed" without an error`);
  }
  return { status: "failed", error };
}

/**
 * 上报只对调用方拿到的那一次节点和 revision 有效：防止过期会话把答案写到已经推进的节点上，
 * 或写到同一节点更早的等待轮次里。
 */
function guardAgainstStaleReport(
  state: RunState,
  nodeId: string,
  options: AdvanceOptions,
): void {
  if (!options.node) {
    throw new Error(
      `Missing --node for run "${state.run_id}"; current node is "${nodeId}"`,
    );
  }
  if (options.node !== nodeId) {
    throw new Error(
      `Stale report for run "${state.run_id}": current node is "${nodeId}", got "${options.node}"`,
    );
  }
  if (options.revision === undefined) {
    throw new Error(
      `Missing --revision for run "${state.run_id}"; current revision is ${state.revision}`,
    );
  }
  if (options.revision !== state.revision) {
    throw new Error(
      `Stale report for run "${state.run_id}": current revision is ${state.revision}, got ${options.revision}`,
    );
  }
}

/** 读取 run 状态并重新加载对应工作流；工作流内容哈希变了就报错，避免用新定义跑旧的 run。 */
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

/**
 * 核对 run.json 中记录的所有产物是否仍然存在且类型未变。
 * 产物目录被手工删除或替换时直接报错，避免把失效路径继续交给 agent。
 */
async function assertRecordedArtifacts(
  state: RunState,
  excludedNodeIds: ReadonlySet<string> = new Set(),
): Promise<void> {
  for (const [nodeId, node] of Object.entries(state.nodes)) {
    if (excludedNodeIds.has(nodeId)) continue;
    for (const [name, artifact] of Object.entries(node.outputs)) {
      const stats = await stat(artifact.path).catch(() => undefined);
      if (!stats) {
        throw new Error(
          `Recorded output "${nodeId}.${name}" is missing at ${artifact.path}; the run directory has been modified, start a new run`,
        );
      }
      if (artifact.type === "file" && !stats.isFile()) {
        throw new Error(
          `Recorded output "${nodeId}.${name}" is no longer a file: ${artifact.path}`,
        );
      }
      if (artifact.type === "directory" && !stats.isDirectory()) {
        throw new Error(
          `Recorded output "${nodeId}.${name}" is no longer a directory: ${artifact.path}`,
        );
      }
    }
  }
}

interface PrepareNextOptions {
  workspaceRoot: string;
  workflow: Workflow;
  state: RunState;
  runDir: string;
}

/** 找一个可以立刻执行的节点；没有则说明整个工作流已走完，收尾为终态。 */
async function prepareNext(options: PrepareNextOptions): Promise<EngineResult> {
  const { workflow, state, runDir, workspaceRoot } = options;

  const node = nextExecutableNode(workflow, state);
  if (!node) {
    state.status = "completed";
    delete state.current_node_id;
    await saveRunState(runDir, state);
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
async function prepareNode(options: PrepareOptions): Promise<EngineResult> {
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
    routes: Object.keys(node.routes ?? {}),
  });
  await writeFile(
    contextPath,
    YAML.stringify(context),
    "utf8",
  );

  state.status = "running";
  state.current_node_id = node.id;
  current.status = "running";
  current.attempt += 1;
  current.started_at = new Date().toISOString();
  delete current.finished_at;
  delete current.question;
  delete current.error;
  delete current.route;
  state.revision += 1;
  await saveRunState(runDir, state);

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
async function completeNode(options: CompleteOptions): Promise<EngineResult | undefined> {
  const { workflow, node, report, state, runDir } = options;
  const current = nodeState(state, node.id);
  const outputDir = path.join(runDir, "nodes", node.id, "output");

  if (report.status === "waiting") {
    current.status = "waiting";
    current.question = report.question;
    delete current.error;
    delete current.route;
    current.outputs = await collectArtifacts(outputDir, node.outputs, {
      allowMissing: true,
    });
    state.status = "waiting";
    state.revision += 1;
    await saveRunState(runDir, state);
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
    delete current.route;
    current.error = failure;
    current.outputs = await collectArtifacts(outputDir, node.outputs, {
      allowMissing: true,
    });
    state.status = "failed";
    delete state.current_node_id;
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
  delete current.question;
  delete current.error;
  const selectedRoute = report.status === "completed" ? report.route : undefined;
  if (selectedRoute) {
    current.route = selectedRoute;
  } else {
    delete current.route;
  }
  delete state.current_node_id;
  sweepSkippedNodes(workflow, state);
  await saveRunState(runDir, state);
  return undefined;
}

/** 构造等待输入的返回结果，带上问题、revision 和节点上下文路径，供 agent 追问用户。 */
function waitingResult(
  state: RunState,
  node: WorkflowNode,
  runDir: string,
): EngineResult {
  const nodeDir = path.join(runDir, "nodes", node.id);
  return {
    action: "request_input",
    run_id: state.run_id,
    node_id: node.id,
    skill: node.skill,
    question: nodeState(state, node.id).question ?? "",
    revision: state.revision,
    context_path: path.join(nodeDir, "context.yaml"),
    output_directory: path.join(nodeDir, "output"),
  };
}

/** 重放等待中的节点：不改变任何状态，只把同一 revision 的问题再返回一次。 */
function replayWaiting(
  workflow: Workflow,
  state: RunState,
  runDir: string,
): EngineResult {
  const nodeId = state.current_node_id;
  const node = workflow.nodes.find((candidate) => candidate.id === nodeId);
  if (!node) throw new Error(`Run state has no node: ${nodeId}`);

  return waitingResult(state, node, runDir);
}

/** 把 run 的最终状态转成对外结果：失败时带上出错节点和错误信息，成功时汇总全部产物。 */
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

  return {
    action: "report_success",
    run_id: state.run_id,
    outputs: aggregateOutputs(state),
  };
}

/** 汇总所有节点产物，键名为 "<节点id>.<产物名>"，值包含绝对路径。 */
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
