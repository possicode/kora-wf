# Engine 条件分支结构改造方案

> 本方案只调整 `engine/src` 中条件判断的**代码结构**，不改变任何对外行为：CLI 参数、
> 返回的 JSON、`run.json` 结构、错误文案、状态迁移均保持不变。
>
> 基线（改造前）：`npm run typecheck` 通过，`vitest` 67 个用例全部通过。
>
> **状态：已实施。** 文中的文件名与行号对应改造前的基线，之后模块已重命名，以当前代码为准：
> `main.ts` → `cli.ts`、`core/index.ts` → `core/commands.ts`、`core/reports.ts` → `core/report-guards.ts`、
> `workflow/definition.ts` → `workflow/loader.ts`；动作 `report_success` / `report_failure` 已改名为
> `run_succeeded` / `run_failed`；测试已从单文件拆为 `engine/tests/` 下按主题分文件。

## 1. 背景与问题

以 `advance` 为例（`engine/src/core/index.ts:91-94`）：

```ts
const node = nodeAwaitingReport(run, input);
assertReportFitsNode(node, input.report);
const outcome = await recordNodeReport(run, node, input.report);
```

读到第二行时，读者会自然理解为「所有上报都要校验分支」。实际上 `assertReportFitsNode` 第一行是
`if (report.status !== COMPLETED || !node.branch) return;`：waiting / failed 上报和非分支节点
都直接返回，只有「completed + 分支节点」才真正校验。真正的状态分流藏在被调函数开头的提前
return 里；同一个 `report.status` 随后在 `recordNodeReport` 里又被判断一遍。

人阅读代码的直觉是：**外层先判断处于什么状态，内层再处理该状态下的细节**。当几种状态都是正常
业务路径，却被写成「提前 return 掉一种、剩下的往下走」时，读者必须读完全部提前 return 才能反推
出「走到这里的是哪种状态」。这类写法代码更短，但可读性差。

本文对 `engine/src` 全部 20 个源文件逐一排查，区分「该改」与「不该改」，并给出改造方案。

## 2. 判定准则

每个场景都按以下准则判定，不凭主观感觉。

### R1：卫语句只用于异常情况

Martin Fowler《重构（第 2 版）》10.3「以卫语句取代嵌套条件表达式」的动机部分原文：

> 条件表达式通常有两种风格。第一种风格是：两个条件分支都属于正常行为。第二种风格则是：只有一个
> 条件分支是正常行为，另一个分支则是异常的情况。……如果两条分支都是正常行为，就应该使用形如
> if…else… 的条件表达式；如果某个条件极其罕见，就应该单独检查该条件，并在该条件为真时立刻从
> 函数中返回。这样的单独检查常常被称为「卫语句」。
>
> 以卫语句取代嵌套条件表达式的精髓就是：给某一条分支以特别的重视。……卫语句告诉阅读者：「这种
> 情况不是本函数的核心逻辑所关心的，如果它真发生了，请做一些必要的整理工作，然后退出。」

推论：提前 return / throw 本身没有问题，问题在于**把正常分支写成了卫语句**。因此：

- 非法参数、过期回执、不变量被破坏、缓存命中等「不是本函数核心关心的情况」→ 保留卫语句；
- 同一状态的几种**正常**结果 → 必须写成平级分支。

### R2：同一状态的平级结果在同一处并列

一个枚举 / 联合类型的多个取值都属于正常路径时，应在同一层用 `switch`（或完整的 if / else if
链）并列写出，读者在一个位置就能看到全部情况。

### R3：同一状态不在多处重复分流

《重构（第 2 版）》第 3 章的坏味道「重复的 switch（Repeated Switches）」：在不同地方反复使用同样
的 switch 逻辑（可能是 switch/case 语句，也可能是连续的 if/else 语句）。问题在于每增加一个分支，
就必须找到所有 switch 逐一更新。

注意区分：对**不同的值**做判断不算重复。例如 `advanceRun` 中按 `outcome.nodeStatus` 的 switch
判断的是引擎判定后的结果，它与上报状态 `report.status` 不同（上报 completed 但产物缺失时会降级
为 failed），因此不属于 R3。

### R4：利用编译器做穷尽检查

`engine/tsconfig.json` 开启了 `strict`。对枚举或可辨识联合写 `switch` 并覆盖全部取值时，TS 能
推断出函数末尾不可达，新增取值而漏写分支时会编译报错。项目中已有证据：`advanceRun` 的 `switch`
没有写结尾 return，仍能通过 `tsc`。

「if 提前 return + 剩余情况往下走」的写法没有这层保护：新增一个状态时编译器不会报错，新状态会
悄悄落进最后那条兜底路径。

### 项目内已有的正确范例

- `engine/src/main.ts:170` `parseNodeReport`：按 `raw.status` 一个 `switch`，每种状态只校验自己的
  字段；
- `engine/src/core/index.ts:95` `advanceRun` 中按 `outcome.nodeStatus` 的 `switch`。

本次改造的目标是让其余代码与这两处保持一致。

## 3. 场景总览

| # | 位置 | 违反准则 | 优先级 |
|---|---|---|---|
| S1 | `advance` 链路：`core/index.ts` / `core/reports.ts` / `core/dispatch.ts` / `core/scheduling.ts` | R1 R2 R3 | 高 |
| S2 | `continue` 链路：`core/index.ts` / `core/scheduling.ts` | R1 R2 R3 | 高 |
| S3 | 模板引用：`workflow/inputs.ts` / `workflow/graph.ts` | R2 R3 R4 | 中 |
| S4 | 产物检查：`state/artifacts.ts` | R2 R3 R4 | 中 |
| S5 | 参数转换：`workflow/params.ts` | R1 R2 | 中 |
| S6 | 终态结果：`core/results.ts` | R2 R4 | 低 |
| S7 | 调度辅助：`core/scheduling.ts` 的 `edgeStatus` / `selectedSuccessor` | R2 R4 | 低 |

不改的场景及理由见 §11。

## 4. S1：advance 链路

### 4.1 现状

```ts
// core/index.ts:91-105
const node = nodeAwaitingReport(run, input);
assertReportFitsNode(node, input.report);
const outcome = await recordNodeReport(run, node, input.report);
switch (outcome.nodeStatus) { ... }

// core/reports.ts:52-64
export function assertReportFitsNode(node, report) {
  if (report.status !== NodeStatus.COMPLETED || !node.branch) return;
  // 校验 report.branch 存在且属于 node.branch
}

// core/dispatch.ts:88-126
export async function recordNodeReport(run, node, report) {
  if (report.status === NodeStatus.WAITING) { scanOutputs …; markNodeWaiting …; return WAITING }
  const scan = await scanOutputs(…);
  if (report.status === NodeStatus.FAILED) { markNodeFailed …; return FAILED }
  if (scan.issues.length > 0) { markNodeFailed …; return FAILED }
  markNodeCompleted(…, node.branch ? report.branch : undefined);
  skipUnselectedBranches(run.workflow, run.state, node);
  await commitNodeChanges(run);
  return COMPLETED;
}

// core/scheduling.ts:102-107
export function skipUnselectedBranches(workflow, state, branchNode) {
  if (!branchNode.branch) return;
  …
}
```

### 4.2 问题

1. **上报状态被判断 3 次（R3）**：`assertReportFitsNode` 第 53 行，`recordNodeReport` 第 95 行和第
   107 行。
2. **正常分支被写成卫语句（R1）**：waiting / failed 都是合法上报，却在 `assertReportFitsNode`
   第一行被提前 return 掉；一个条件里还混了「上报状态」和「是否分支节点」两个维度。
3. **三种平级结果没有并列（R2）**：`recordNodeReport` 把 waiting / failed / completed 写成
   「两个提前 return + 兜底」，看不出三者平级；`scanOutputs` 也因此被写了两次，而实际上每条
   路径都会调用。
4. **「是否分支节点」被判断 3 次（R3）**：`reports.ts:53`、`dispatch.ts:120`、`scheduling.ts:107`。
   `skipUnselectedBranches` 对非分支节点静默 return，调用方读不出这一点。
5. **两条 failed 落库代码重复**：`dispatch.ts:108-110` 与 `dispatch.ts:115-117`。

### 4.3 目标结构

```ts
// core/index.ts
export async function advanceRun(env, input) {
  const run = await loadRun(env.skillRoot, input.runId);
  if (isRunFinished(run.state)) return finalResult(run.state);

  const node = nodeAwaitingReport(run, input);
  const outcome = await recordNodeReport(run, node, input.report);
  switch (outcome.nodeStatus) { … }   // 不变
}

// core/dispatch.ts
export async function recordNodeReport(run, node, report): Promise<NodeOutcome> {
  const { outputDir } = nodePaths(run.dir, node.id);
  // 每种上报都要记录当前已有的产物：waiting / failed 保留半成品，completed 还要求全部合格。
  const scan = await scanOutputs(outputDir, node.outputs);

  switch (report.status) {
    case NodeStatus.WAITING:
      markNodeWaiting(run.state, node.id, report.question, scan.outputs);
      await commitRunTransition(run, {
        status: RunStatus.WAITING,
        currentNodeId: node.id,
        bumpRevision: true,
      });
      return { nodeStatus: NodeStatus.WAITING };

    case NodeStatus.FAILED:
      return failNode(run, node, report.error, scan.outputs);

    case NodeStatus.COMPLETED: {
      // 分支是否合法属于「调用无效」，必须在任何写状态之前抛出（protocol.ts 第 1 类）。
      const branch = node.branch ? requireBranch(node, report.branch) : undefined;
      if (scan.issues.length > 0) {
        return failNode(run, node, scan.issues.join("; "), scan.outputs);
      }
      markNodeCompleted(run.state, node.id, scan.outputs, branch);
      if (node.branch) skipUnselectedBranches(run.workflow, run.state, node);
      await commitNodeChanges(run);
      return { nodeStatus: NodeStatus.COMPLETED };
    }
  }
}

/** 节点与 run 一起记为 failed 并落盘。 */
async function failNode(run, node, error, outputs): Promise<NodeOutcome> {
  markNodeFailed(run.state, node.id, error, outputs);
  await commitRunTransition(run, { status: RunStatus.FAILED });
  return { nodeStatus: NodeStatus.FAILED, error };
}

// core/reports.ts：替换 assertReportFitsNode
/** 分支节点完成时必须选择一个已声明的分支键，返回该键。 */
export function requireBranch(node: WorkflowNode, branch: string | undefined): string {
  const branches = node.branch ?? {};
  const keys = Object.keys(branches).join(", ");
  if (!branch) {
    throw new Error(`Node "${node.id}" must report a branch; use one of ${keys}`);
  }
  if (!Object.hasOwn(branches, branch)) {
    throw new Error(`Unknown branch "${branch}" for node "${node.id}"; use one of ${keys}`);
  }
  return branch;
}

// core/scheduling.ts
export function skipUnselectedBranches(workflow, state, branchNode) {
  if (!branchNode.branch) {
    throw new Error(`Node "${branchNode.id}" is not a branch node`);
  }
  …   // 其余不变
}
```

`requireBranch` 只在分支节点上调用。签名接收 `WorkflowNode`，内部用 `node.branch ?? {}` 满足类型，
调用点已由 `node.branch ?` 保证非空。实现时也可以改成传入 `node.id` 和 `node.branch`，以去掉
`?? {}`，二选一即可。

改造后，「上报状态」只在 `recordNodeReport` 一处分流，「是否分支节点」只在 completed 分支内
判断，`advanceRun` 只剩「找节点 → 记录 → 按判定结果响应」三步。

### 4.4 行为等价性论证

| 关注点 | 改造前 | 改造后 | 结论 |
|---|---|---|---|
| 非法 / 缺失分支在写状态前抛错 | `assertReportFitsNode` 在 `recordNodeReport` 前抛 | `requireBranch` 在 `markNode*` / `commit*` 前抛 | 等价。中间多了一次 `scanOutputs`，它只读文件且不抛异常（`artifacts.ts:24` 用 `catch` 收集为 issue） |
| 非法分支 + 产物缺失 | 抛分支错误 | `requireBranch` 位于 `scan.issues` 判断之前，仍抛分支错误 | 等价 |
| waiting / failed 上报带了 branch | 忽略 | 只在 completed 分支读 `report.branch` | 等价，符合「agent 上报宽松」原则 |
| 非分支节点 completed 带了 branch | `markNodeCompleted` 收到 `undefined` | `node.branch ?` 为假时为 `undefined` | 等价 |
| 非分支节点完成后的 skip | `skipUnselectedBranches` 内部静默 return | 调用方 `if (node.branch)` 不调用 | 等价 |
| waiting 时扫描产物 | 扫描 | 扫描（统一前移） | 等价 |
| 错误文案 | — | 两条 throw 文案原样保留 | 等价 |

### 4.5 测试保护

现有用例：`validates branch selection on branch nodes`、`selects a branch through the CLI`、
`requires every declared output when a node completes`、`rejects an empty file output`、
`replays a waiting report without restarting the node`、`keeps the verification artifact when
acceptance fails`、`executes one branch, skips the sibling subgraph, and reaches the join`。

建议补充：**分支节点上报非法分支，同时缺少声明产物**时抛分支错误，且 `run.json` 未被修改。
用于固定 4.4 第二行的顺序约束。

## 5. S2：continue 链路

### 5.1 现状

```ts
// core/index.ts:64-78
if (isRunFinished(state)) return finalResult(state);
const node = nodeToContinue(workflow, state);
if (!node) return settleRun(run);
if (nodeState(state, node.id).status === NodeStatus.WAITING) return waitingResult(run, node);
await assertRecordedArtifacts(state);
return dispatchNode(env, run, node, { outputs: "keep" });

// core/scheduling.ts:80-94
export function nodeToContinue(workflow, state) {
  if (!state.current_node_id) return entryNode(workflow);
  const status = nodeState(state, state.current_node_id).status;
  const node = nodeById(workflow, state.current_node_id);
  if (status === NodeStatus.COMPLETED) return nextNodeAfter(workflow, state, node);
  if (isNodeUnfinished(status)) return node;
  if (status === NodeStatus.SKIPPED) throw …;
  return undefined;
}
```

### 5.2 问题

1. **当前节点状态被判断两处（R3）**：先在 `nodeToContinue` 内按 completed / 未完成 / skipped /
   其他分流，回到 `continueRun` 又单独判断一次 `=== WAITING`。`WAITING` 被 `isNodeUnfinished`
   吞掉后，在外层被重新拆出来。
2. **`undefined` 混合了两种语义（R2）**：「当前节点 failed」与「终点节点已完成、没有后继」都返回
   `undefined`，调用方只能统一 `settleRun`，读代码时看不出有两种来源。
3. **平级情况被拆散（R1）**：函数注释列出了 4 种平级情况，代码却分散在两个函数的提前 return 里。
   `nodeToContinue` 只有这一个调用方（已用 Grep 确认），拆出这个函数并没有带来复用。

### 5.3 目标结构

外层先看 run 状态，内层再看当前节点状态：

```ts
// core/index.ts
export async function continueRun(env, input) {
  const run = await loadRun(env.skillRoot, input.runId);
  const { workflow, state } = run;

  if (isRunFinished(state)) return finalResult(state);

  // 只有新建后、入口节点派发前中断时才没有当前节点。
  if (state.current_node_id === undefined) {
    return resumeNode(env, run, entryNode(workflow));
  }

  const current = nodeById(workflow, state.current_node_id);
  switch (nodeState(state, current.id).status) {
    case NodeStatus.WAITING:
      // 原样重放问题，revision 不变。
      return waitingResult(run, current);

    case NodeStatus.PENDING:
    case NodeStatus.RUNNING:
      // 节点被中断，接着执行。
      return resumeNode(env, run, current);

    case NodeStatus.COMPLETED: {
      // 节点结果已落盘、下一个节点尚未交接时中断：直接解析后继。
      const next = nextNodeAfter(workflow, state, current);
      return next ? resumeNode(env, run, next) : settleRun(run);
    }

    case NodeStatus.FAILED:
      return settleRun(run);

    case NodeStatus.SKIPPED:
      throw new Error(`Current node "${current.id}" cannot be skipped`);
  }
}

/** 续跑一个节点：先核对历史产物，防止被手工删改后把失效路径交给下游节点。 */
async function resumeNode(env, run, node): Promise<DispatchResult> {
  await assertRecordedArtifacts(run.state);
  return dispatchNode(env, run, node, { outputs: "keep" });
}
```

同时删除 `scheduling.ts` 中的 `nodeToContinue` 及其在 `index.ts` 中的 import。`isNodeUnfinished`
仍被 `assertWorkflowSettled` 使用，保留。

### 5.4 行为等价性论证

| 情况 | 改造前 | 改造后 | 结论 |
|---|---|---|---|
| run 已终态 | `finalResult` | `finalResult` | 等价 |
| 无当前节点 | 取入口节点；若其为 WAITING 则重放，否则核对产物后 keep 派发 | 核对产物后 keep 派发入口节点 | 在不变量下等价，见下方证明 |
| 当前 WAITING | 重放问题，不核对产物 | 重放问题，不核对产物 | 等价 |
| 当前 PENDING / RUNNING | 核对产物后 keep 派发 | 同 | 等价 |
| 当前 COMPLETED 且有后继 | `nextNodeAfter` 返回的节点必为 PENDING（否则抛错），因此不会命中 WAITING 判断，直接核对产物后 keep 派发 | 同 | 等价 |
| 当前 COMPLETED 且为终点 | `settleRun`，不核对产物 | 同 | 等价 |
| 当前 FAILED | `settleRun` | `settleRun` | 等价 |
| 当前 SKIPPED | 抛同一文案 | 抛同一文案 | 等价 |
| 当前节点 id 不在工作流中 | `nodeById` 抛 `Unknown node` | 同 | 等价（用例 `rejects a run whose waiting node is not in the workflow`） |

**「无当前节点」分支的不变量证明**：`current_node_id` 只由 `commitRunTransition` 写入
（`state/transitions.ts:44-48`），且只有不传 `currentNodeId` 时才会删除它。全部调用点：

- `dispatch.ts:65` 派发：传入 `currentNodeId`；
- `dispatch.ts:98` waiting：传入 `currentNodeId`；
- `dispatch.ts:109`、`dispatch.ts:116`、`dispatch.ts:146`：只传 `status: FAILED`；
- `dispatch.ts:135` 收尾：只传 `FAILED / COMPLETED`。

因此「run 非终态且没有 `current_node_id`」只出现在 `createRun` 刚落盘、入口节点尚未派发时，此时
入口节点必为 PENDING（`core/run.ts:30`），不可能是 WAITING。改造前的 WAITING 判断在这条路径上
不可达，删除它不改变行为。

FAILED 分支同理：`markNodeFailed` 之后总是紧跟 `commitRunTransition(FAILED)`，正常情况下会先被
`isRunFinished` 拦截。这里保留 `settleRun`，只为与改造前在异常状态下的表现一致。

### 5.5 测试保护

现有用例覆盖了终态重放、等待重放、中断后续跑：`returns the terminal result again for a finished
run`、`replays a waiting report without restarting the node`、`replays the waiting report recorded
in run.json`、`starts a new attempt when an unfinished node is reissued`、`rejects a run whose
waiting node is not in the workflow`。

**缺口**：用 Grep 检索 `engine/tests/engine.test.ts`，没有找到模拟「节点已完成、下一个节点尚未交接」
后再执行 continue 的用例。**改造 S2 前必须先补以下两个测试，并在改造前跑通**：

1. 中间节点：A 完成并派发 B 后，手工改写 `run.json`，把 `current_node_id` 改回 A，把 B 改回
   `{ status: "pending", attempt: 0, outputs: {} }`。执行 continue，期望返回 B 的 `execute_node`，
   且 B 的 attempt 为 1。
2. 终点节点：最后一个节点完成前，把 `run.json` 构造成「终点节点 completed、run 仍为 running、
   `current_node_id` 指向终点节点」。执行 continue，期望返回 `report_success`，且 run 状态为
   completed。

## 6. S3：模板引用种类与解析结果

### 6.1 现状与问题

`TemplateReference` 是按 `kind` 区分的可辨识联合（`"param" | "output"`），在两个文件里都写成
「param 提前处理，其余默认当 output」：

- `workflow/inputs.ts:158-179` `resolveExpression`：`if (reference.kind === "param") { … return }`，
  之后的代码默认是 output；
- `workflow/graph.ts:204-232` `validateWorkflowGraph`：`if (reference.kind === "param") { … continue }`，
  之后的代码默认是 output。

两处都违反 R2 和 R4（以后新增一种引用会被悄悄当成 output），同时构成 R3。

`ResolvedExpression` 按 `status` 区分 VALUE / SKIPPED / INVALID，在 `inputs.ts` 的
`resolveTemplate` 中被处理两次，顺序还不一致：

- 整串引用（117-119 行）：VALUE 提前 return，INVALID 记录 issue，SKIPPED 被隐含在最后的
  `return null` 里，只能靠注释知道；
- 内嵌引用（124-132 行）：SKIPPED、INVALID 各自提前 return，VALUE 兜底。

### 6.2 目标结构

```ts
// inputs.ts resolveExpression
switch (reference.kind) {
  case "param": {
    const value = getNested(sources.params, [reference.name, ...reference.path]);
    return value === undefined
      ? { status: ResolutionStatus.INVALID, issue: `Unknown workflow input expression: ${reference.expression}` }
      : { status: ResolutionStatus.VALUE, value };
  }
  case "output":
    return resolveOutputReference(reference, sources);   // 原 169-179 行逻辑原样搬入
}

// inputs.ts resolveTemplate —— 整串引用
switch (resolved.status) {
  case ResolutionStatus.VALUE:
    return resolved.value;
  case ResolutionStatus.SKIPPED:
    return null;   // 整串引用允许解析为 null，表示该产物来自被跳过的分支
  case ResolutionStatus.INVALID:
    issues.push(resolved.issue);
    return null;
}

// inputs.ts resolveTemplate —— 内嵌引用
switch (resolved.status) {
  case ResolutionStatus.VALUE:
    return formatEmbeddedValue(resolved.value);
  case ResolutionStatus.SKIPPED:
    issues.push(`Cannot embed output from a skipped node in a string: ${resolved.expression}`);
    return "";
  case ResolutionStatus.INVALID:
    issues.push(resolved.issue);
    return "";
}

// graph.ts validateWorkflowGraph
for (const reference of templateReferences(node.inputs)) {
  switch (reference.kind) {
    case "param":
      assertParamReference(workflow, node, reference);
      break;
    case "output":
      assertOutputReference(nodesById, nodeDominators, node, reference);
      break;
  }
}
```

`resolveOutputReference` 内部「有产物 → VALUE；节点 skipped → SKIPPED；否则 INVALID」是按优先级
依次回退，不是同一状态的平级分流，保持原写法。

`assertParamReference` / `assertOutputReference` 是从原循环体中原样抽出的私有函数，throw 文案不变。
如果不想新增函数，也可以把原代码直接放进两个 `case`，结构效果相同。

### 6.3 行为等价性与测试

每个 `case` 的代码都从原分支原样搬入，判断顺序不变。覆盖用例：`parses templates the same way at
load time and at runtime`、`resolves a skipped node reference to null and reports embedding it in
a string`、`fails the run instead of throwing when a node input cannot be resolved`、`rejects a data
dependency that does not dominate its consumer`、`resolves upstream artifacts to their real paths`。

## 7. S4：产物类型检查

### 7.1 现状与问题

`state/artifacts.ts:95-117` `inspectOutput` 中对 `spec.type` 交错判断了 4 次：

```text
FILE 且非文件 → issue
DIRECTORY 且非目录 → issue
FILE 且为空 → issue
DIRECTORY → 读目录内容 → issue
```

读者需要在 4 个 if 之间来回对照，才能拼出「文件要检查什么」「目录要检查什么」（R2、R3）。
同文件 `assertRecordedArtifacts`（58-67 行）里，对 `artifact.type` 也是两个平行的 if。

### 7.2 目标结构

```ts
// inspectOutput：前两个卫语句保留（路径越界、不存在都与类型无关，属于异常）
if (!isInside(outputDir, absolutePath)) return { name, issue: … };
const stats = await lstat(absolutePath).catch(() => undefined);
if (!stats) return { name, issue: … };

switch (spec.type) {
  case ArtifactType.FILE:
    if (!stats.isFile()) return { name, issue: `Output "${name}" must be a file: ${spec.path}` };
    if (stats.size === 0) return { name, issue: `Output "${name}" must be a non-empty file: ${spec.path}` };
    break;
  case ArtifactType.DIRECTORY: {
    if (!stats.isDirectory()) return { name, issue: `Output "${name}" must be a directory: ${spec.path}` };
    const hasContent = await directoryHasNonEmptyFile(absolutePath).catch(() => undefined);
    if (hasContent === undefined) return { name, issue: `Output "${name}" cannot be read: ${spec.path}` };
    if (!hasContent) return { name, issue: `Output "${name}" must contain at least one non-empty file: ${spec.path}` };
    break;
  }
}
return { name, artifact: { path: absolutePath, type: spec.type } };

// assertRecordedArtifacts 循环体内
switch (artifact.type) {
  case ArtifactType.FILE:
    if (!stats.isFile()) throw new Error(`Recorded output "${nodeId}.${name}" is no longer a file: ${artifact.path}`);
    break;
  case ArtifactType.DIRECTORY:
    if (!stats.isDirectory()) throw new Error(`Recorded output "${nodeId}.${name}" is no longer a directory: ${artifact.path}`);
    break;
}
```

每个类型分支内部的 if 都是「不合格就退出」的检查，属于 R1 的合理用法。

### 7.3 行为等价性与测试

对任一给定类型，原代码只会命中该类型相关的 if，且命中顺序与新代码的 `case` 内顺序一致，issue
文案不变。覆盖用例：`requires every declared output when a node completes`、`rejects an empty file
output`、`rejects a directory output without a non-empty file`。

## 8. S5：参数值转换

### 8.1 现状与问题

`workflow/params.ts:28-64` `coerceParameterValue`：

```ts
const hasDefault = Object.hasOwn(spec, "default");
const defaultValue = spec.default;
if (typeof rawValue !== "string" || typeof defaultValue === "string") return rawValue;
if (hasDefault && typeof defaultValue === "number") { … }
if (hasDefault && typeof defaultValue === "boolean") { … }
// 其余：按 YAML 解析
```

1. 第一个条件混合了两个维度：「传入值已经是类型化值」（无需转换，属于卫语句）和「默认值是字符串」
   （正常分支之一）。
2. 按默认值类型分成 string / number / boolean / 其他 4 种平级情况，却写成提前 return 链加兜底（R2）。
3. `hasDefault &&` 是多余的：没有默认值时 `typeof defaultValue` 为 `"undefined"`，不可能等于
   `"number"` 或 `"boolean"`。`jsonValueSchema` 不接受 `undefined`，所以也不存在「声明了
   default 但值为 undefined」的情况。

### 8.2 目标结构

```ts
function coerceParameterValue(key: string, rawValue: JsonValue, spec: ParamSpec): JsonValue {
  // 调用方直接传了类型化的值（非 CLI 字符串），无需转换。
  if (typeof rawValue !== "string") return rawValue;

  // CLI 传入的都是字符串，按默认值的类型转换。
  switch (typeof spec.default) {
    case "string":
      return rawValue;
    case "number":
      return parseNumberParam(key, rawValue);
    case "boolean":
      return parseBooleanParam(key, rawValue);
    default:
      // 没有默认值，或默认值为对象 / 数组 / null：按 JSON 兼容的 YAML 解析。
      return parseYamlParam(key, rawValue);
  }
}
```

三个 `parse*Param` 函数由原分支代码原样抽出，错误文案不变。这里 `typeof` 的结果是字符串字面量
联合，TS 无法对 `default` 分支做穷尽检查，但 4 种情况已经在同一层并列，满足 R2。

### 8.3 行为等价性与测试

逐个取值对照：

| 输入 | 改造前 | 改造后 |
|---|---|---|
| 非字符串 raw | 原样返回 | 原样返回 |
| string 默认值 | 原样返回 | 原样返回 |
| number 默认值 | `Number` 转换 | 同 |
| boolean 默认值 | 解析 true / false | 同 |
| 无默认值 / object / array / null 默认值 | YAML 解析 | 同 |

覆盖用例：`overrides workflow parameter defaults through start options`、`accepts parameter overrides
through the start command`、`uses the parameter values defined by the workflow`、`requires parameters
declared without defaults`。

## 9. S6：终态结果

### 9.1 现状与问题

`core/results.ts:43-60` `finalResult`：`if (state.status === FAILED) { … return }`，之后默认按成功
处理。FAILED 与 COMPLETED 是平级的两种终态（R2）。如果误传一个未结束的 run，会悄悄返回
`report_success`（R4）。

### 9.2 目标结构

```ts
export function finalResult(state: RunState): RunFinished {
  switch (state.status) {
    case RunStatus.FAILED: { … }   // 原逻辑
    case RunStatus.COMPLETED:
      return { action: EngineAction.REPORT_SUCCESS, run_id: state.run_id, outputs: aggregateOutputs(state) };
    case RunStatus.RUNNING:
    case RunStatus.WAITING:
      throw new Error(`Run "${state.run_id}" is not finished: ${state.status}`);
  }
}
```

### 9.3 行为等价性

已用 Grep 确认全部 3 个调用点都只会传入终态：

- `core/index.ts:68` 与 `core/index.ts:89`：前面有 `isRunFinished` 判断；
- `core/dispatch.ts:136`：前一行刚提交了 `FAILED` 或 `COMPLETED`。

新增的 throw 在正常路径上不可达，属于 `protocol.ts` 第 2 类（不变量被破坏）错误。

## 10. S7：调度辅助函数

### 10.1 `edgeStatus`（`core/scheduling.ts:169-177`）

现状：SKIPPED → DEAD；COMPLETED → 按分支键判断 LIVE / DEAD；**其余全部 → PENDING**。其中 FAILED
也被映射成 PENDING，`assertNodeCanRetry` 依赖这个行为来报告「依赖未完成」，但代码里看不出来。

目标：

```ts
switch (source.status) {
  case NodeStatus.SKIPPED:
    return EdgeStatus.DEAD;
  case NodeStatus.COMPLETED:
    return edge.branchKey === undefined || source.branch === edge.branchKey
      ? EdgeStatus.LIVE
      : EdgeStatus.DEAD;
  case NodeStatus.PENDING:
  case NodeStatus.RUNNING:
  case NodeStatus.WAITING:
  case NodeStatus.FAILED:   // 源节点失败：下游尚未确定，按未决处理（retry 依此报告依赖未完成）
    return EdgeStatus.PENDING;
}
```

### 10.2 `selectedSuccessor`（`core/scheduling.ts:206-220`）

现状：`if (node.next !== undefined) return …; if (!node.branch) return undefined;` 后接分支逻辑。
「终点节点」这一正常情况被写成了否定形式的提前 return，夹在两种出边中间。

目标：与 `workflow/graph.ts:27` 的 `successorEdges` 保持同样的肯定写法，按「next → branch → 终点」
依次列出：

```ts
if (node.next !== undefined) return nodeById(workflow, node.next);
if (node.branch) {
  const selected = selectedBranch(state, node);
  const target = node.branch[selected];
  if (!target) throw new Error(`Unknown selected branch "${selected}" for node "${node.id}"`);
  return nodeById(workflow, target);
}
return undefined;   // 终点节点：没有出边
```

这里不强制改成 `switch`。`next` 与 `branch` 是两个可选字段，不是单一的判别字段，三个并列的分支
已经满足 R2。

### 10.3 行为等价性与测试

两处都只调整结构，映射关系逐项不变。覆盖用例：`retries a branch decision and rejects retrying a
skipped branch`、`rejects retrying unknown nodes or nodes whose dependencies are incomplete`、
`resolves nested branches and only activates the fully selected path`、`skips multiple unchosen
paths that rejoin before propagating downstream`。

## 11. 判定为合理、不改的场景

以下都属于 R1：提前 return / throw 处理的是异常或「本次无事可做」的情况，正常路径只有一条。

| 位置 | 理由 |
|---|---|
| `core/reports.ts:14` `nodeAwaitingReport` | 全部是对缺失 / 过期回执的 throw，属于 protocol 第 1 类 |
| `core/index.ts:68`、`core/index.ts:89` `isRunFinished` | 外层先看 run 状态，本身就是「先判状态」的结构 |
| `core/scheduling.ts:140` `assertNodeCanRetry` | 断言函数，只有 throw |
| `core/scheduling.ts:44` `nextNodeAfter` 中的不变量 throw | 不变量被破坏 |
| `core/scheduling.ts:30` `entryNode`、`:222` `selectedBranch`，`state/schema.ts:55` `nodeState`，`workflow/graph.ts:5` `nodeById` | 查找失败即抛错 |
| `core/scheduling.ts:191` `nodeReadiness` 的「无入边」 | 唯一入口节点的特殊情况 |
| `core/dispatch.ts:57` 输入解析失败 | 少见的失败路径，主路径是派发 |
| `workflow/graph.ts:42`、`:66` 缓存命中 | 典型卫语句 |
| `workflow/params.ts:5` `resolveWorkflowParams` | 「传入值 → 默认值 → 必填报错」是优先级回退，不是平级分流 |
| `workflow/inputs.ts:101-111` `resolveTemplate` 按值类型分流 | 数组 / 对象 / 非字符串 / 字符串每支都完整处理并返回，已在同一层并列 |
| `workflow/definition.ts`、`state/store.ts`、`main.ts` 中的参数与文件校验 | 输入校验 |
| `main.ts:170` `parseNodeReport` | 本身就是范例 |

## 12. 实施计划

每一步单独提交，提交信息沿用仓库现有的 `refactor(engine): …` 风格。每一步都必须满足 §13 的验收
条件后才能进入下一步。

| 步骤 | 内容 | 前置条件 | 涉及文件 |
|---|---|---|---|
| 1 | S1 advance 链路 | 先补 §4.5 的测试 | `core/index.ts` `core/reports.ts` `core/dispatch.ts` `core/scheduling.ts` |
| 2 | S2 continue 链路 | **先补 §5.5 的两个测试并跑通** | `core/index.ts` `core/scheduling.ts` |
| 3 | S3 模板引用与解析结果 | — | `workflow/inputs.ts` `workflow/graph.ts` |
| 4 | S4 产物类型检查 | — | `state/artifacts.ts` |
| 5 | S5 参数转换 | — | `workflow/params.ts` |
| 6 | S6 + S7 | — | `core/results.ts` `core/scheduling.ts` |

每一步同步更新受影响的注释：

- 步骤 1：`core/index.ts` 中 `advanceRun` 的文档注释，`core/dispatch.ts` 中 `recordNodeReport` 的
  注释，`core/reports.ts` 文件头注释。
- 步骤 2：`core/index.ts` 中 `continueRun` 的文档注释，`core/scheduling.ts` 文件头注释。

`docs/workflow-control-flow-v2.md` §14 的代码改动映射表提到了 `nodeToContinue`。该表记录的是 V2
当时的改动，路径也已经是旧的 `engine/src/runtime/`，属于历史文档，本次不修改。

## 13. 验收标准

每一步完成后执行：

```bash
cd engine && npm run typecheck && npm test
```

- `tsc` 无错误；
- 原有 67 个用例和新增用例全部通过；
- 不修改任何现有测试的断言（只允许新增用例）；
- 对外行为不变：返回的 JSON 结构、错误文案、`run.json` 字段均与改造前一致。

全部完成后，按 `AGENTS.md` 的要求重新构建 `.agents/skills/kora-wf/scripts/run.mjs`：

```bash
npm --prefix engine run build
```

## 14. 非目标与遗留项

- **不引入多态 / 状态模式**。《重构》在「以多态取代条件表达式」一节中明确表示，大部分条件逻辑只需要
  基本的 if/else 和 switch。本项目的状态枚举规模较小，`switch` 已足够。
- **不调整 protocol 的错误分类**（`protocol.ts:141-162`），只保证每条 throw 所在的位置仍满足原分类。
- **遗留项（本次不处理）**：`continue` 在「当前节点已完成、交接到下一个节点」时用
  `outputs: "keep"`，而 `advance` 推进到下一个节点时用 `outputs: "reset"`。正常情况下下一个节点
  还没有目录，两种方式结果相同，但语义不一致，建议另开一项评估。
