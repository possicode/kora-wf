# 工作流控制流 V2 方案

> 本方案是对编排模型的重构，不兼容 V1。V1 的 `needs` / `routes` 概念全部废弃，
> 不保留任何旧命名。阅读本文不需要先读 V1。
>
> **本期范围**：实现 `next`（线性）与 `branch`（XOR 分支）。`fork`（并行）本期不实现，
> 但模型已为其预留扩展位（见 §17）。

## 1. 目标与动机

### 1.1 V1 的问题

V1 用 `needs`（反向数据依赖）同时承担两件事：数据依赖与执行顺序；分支用 `routes`
单独声明。由此带来三个结构性问题：

- **两套事实来源**：`routes` 的目标必须同时出现在目标节点的 `needs` 里，信息冗余，
  改一处漏一处就出错。
- **意图不可局部判读**：一个节点是「串行后继」还是「并行扇出」，分散在各下游节点的
  `needs` 里，作者看单个节点看不出走向，且容易把串行误写成扇出。
- **调度依赖全局推断**：分支归属靠 `branch scope` 的可达性分析（`branchScopes` /
  `branchConvergenceDecisions` / `analyzeBranches`）推导，逻辑复杂且只服务于串行 XOR。

### 1.2 V2 的核心思想

> **只有「分叉」需要声明类型；「汇合」用一条统一规则自动处理，无需 join 网关。**

- 控制流显式化：每个节点用 `next` / `branch`（未来加 `fork`）声明出边，一眼可读走向。
- 数据与控制分离：`inputs` 已经引用上游产物，数据依赖从中自动推导，`needs` 废弃。
- 调度去全局化：边的死活是节点状态的纯函数，就绪 / 跳过各一条本地规则，
  删除全部可达性分支分析。

### 1.3 本期范围与演进

本期（V2 首个迭代）实现：

- 线性串行（`next`）。
- XOR 条件分支（`branch`）与分支汇合（XOR-join）。
- 嵌套（分支内再分支），不允许成环。

设计预留、本期不实现：

- 并行扇出 `fork`（AND-split）与并行汇合（AND-join）。

关键点：V2 采用「控制图 + 边死活」模型，当前调度器沿一个活动节点直接解析唯一后继。
多入边汇合在「分支汇合」中已经用到。未来增加 `fork` 可以复用边死活与汇合规则，
但还需要扩展执行前沿以保存多个直接后继（见 §17）。

### 1.4 执行语义说明

引擎由 agent 驱动，一次执行一个节点，`run.json` 只有一个 `current_node_id`。
后期的 `fork` 属于「逻辑并行」：多个下游最终都会执行、由引擎按声明序逐个调度、
在汇合点合流，**对节点技能透明，agent 无需感知并行**。真正的并发执行（多节点同时
在跑）不在 V2 规划内，那需要多活节点与每节点 revision 等更大的状态模型改造。

## 2. 节点定义

节点通过互斥字段声明出边；都不写表示终点节点。本期可用字段为 `next` 与 `branch`。

```yaml
nodes:
  # 线性：跑完 requirements → 跑 review
  - id: requirements
    skill: webapp-requirements
    next: review

  # XOR 分支：review 运行时在 approved / revise 中择一
  - id: review
    skill: webapp-solution-review
    branch:
      approved: build
      revise: fix_requirements

  - id: build
    skill: webapp-build
    next: test

  - id: fix_requirements
    skill: webapp-revise-requirements
    next: release

  - id: test
    skill: webapp-test
    next: release

  # release 无出边 → 终点；它是 approved 路径(test) 与 revise 路径(fix) 的汇合点(XOR-join)
  - id: release
    skill: webapp-release
    outputs:
      note: { path: release-note.md }
```

### 2.1 字段规则

| 字段 | 形态 | 语义 |
| --- | --- | --- |
| `next` | 字符串（节点 id） | 单继，跑完当前节点后执行该节点 |
| `branch` | map：分支键 → 节点 id，≥ 2 条 | 条件分叉，运行时择一执行 |
| `fork` | 节点 id 数组，长度 ≥ 2 | 并行分叉，所有目标都执行（**本期 schema 不含，见 §17**） |
| 均省略 | — | 终点节点 |

约束：

- `next` / `branch`（未来含 `fork`）至多声明一个。
- 节点 id 匹配 `^[a-z][a-z0-9_-]*$`；分支键匹配 `^[a-z][a-z0-9_-]*$`，仅在所属节点内唯一。
- `branch` 目标互不相同。
- 所有出边目标必须是真实存在的节点。
- 控制图不允许成环。

### 2.2 数据依赖来自 inputs

节点不再声明依赖。数据依赖从 `inputs` 的模板引用自动推导：任何
`${nodes.<id>.outputs.<name>}` 都表示对 `<id>` 产物的依赖。

```yaml
inputs:
  approved_build: ${nodes.c2.outputs.build_report}
# => 数据依赖集合包含 c2
```

数据依赖只用于两件事：解析产物绝对路径（运行时）、静态安全校验（见 §7）。
它不参与「决定下一个执行谁」——那完全由控制图决定。

## 3. 控制图与边死活

### 3.1 边的构造

- 出边 `successors(node)`：
  - `next` → `[next]`
  - `branch` → `Object.values(branch)`，每条边附带其分支键
  - 终点 → `[]`
  - （扩展）`fork` → `fork`，全部为并列 live 出边；本期不实现
- 入边 `incoming(nodeId)`：反转出边得到，形如 `(source, branchKey?)`。
- 入口节点：无入边的节点。每个工作流必须且只能有一个入口节点。

### 3.2 边死活是节点状态的纯函数

边的状态不持久化，运行时由源节点状态推导：

```text
edge(source → target, branchKey?):
  source.status == "skipped"                      → dead
  source.status == "completed":
      next（以及未来的 fork）                      → live
      branch 且 source.branch == branchKey        → live
      branch 且 source.branch != branchKey        → dead
  其它 (pending / running / waiting / failed)     → pending
```

`source.branch` 是分支节点完成时记录的所选分支键（§5）。

## 4. 调度规则

对一个处于 `pending` 的节点 `N`，依据其入边判定处置：

```text
inc = incoming(N)
inc 为空                 → execute   // 起始节点
任一入边 pending         → wait
否则（全部已定）:
    任一入边 live         → execute
    全部 dead            → skip
```

- **execute**：可执行，交给 agent。
- **wait**：前驱未就绪，继续等待。
- **skip**：所有入边都死，节点进入 `skipped` 终态。

这一条规则同时覆盖两类汇合：

- **分支汇合（XOR-join）**：被选中那条前驱 live、其余 dead，只等 live 的那条。（本期）
- **并行汇合（AND-join）**：全部入边都是 live，等齐全部前驱。（随 `fork` 落地）

> 多入边 + 该就绪规则在本期就被「分支汇合」用到（两条分支 `next` 到同一节点）。
> `fork` 落地时可以复用这条规则，但需要扩展调度器的多后继状态。

### 4.1 跳过级联

`skipUnselectedBranches` 只从当前分支节点**未选中**的分支入口开始传播，不扫描整张图。
队列中的节点只有在全部入边都为 dead 时才标记为 `skipped`；节点被标记后，其出边变 dead，
再把后继加入队列。

如果多条未选分支先汇合再继续向下，汇合节点可能被多个前驱重复加入队列。最后一次使其
全部入边变 dead 的传播会重新判定并跳过该节点，因此不需要全局遍历或额外轮次。

### 4.2 选择下一个执行节点

`start` 从唯一入口节点开始。此后每次 `advance` 都从刚完成的当前节点直接解析后继：

```text
next   → next 指向的节点
branch → branch[本次上报的分支键]
终点   → 没有直接后继
```

选中的后继仍要通过 §4 的入边规则确认能够执行。合法单入口工作流中它此时必定为
`execute`；如果仍为 `wait` 或 `skip`，说明控制流或持久化状态不一致，直接报错。

`continue` 也使用同一模型：`running` / `waiting` / `pending` 节点原样继续；当前节点已经
`completed` 但交接尚未落盘时，直接解析它的后继。

### 4.3 拓扑序

控制图仍用 Kahn 算法做拓扑排序，用于加载期成环检测和重试下游计算。调度不再按拓扑序
扫描节点，因此拓扑序不决定同一路径上的下一个节点；路径顺序由 `next` / `branch` 直接
决定。排序失败（仍有节点入度不为 0）即存在环，加载期报错。

## 5. 节点执行协议

### 5.1 分支节点必须选择分支键

声明了 `branch` 的节点完成时，必须上报一个合法分支键：

```bash
advance <run-id> \
  --node review \
  --revision 5 \
  --status completed \
  --branch approved
```

规则：

- `completed` + 合法 `--branch`：节点完成并激活对应分支。
- 声明了 `branch` 但未传 `--branch`：拒绝。
- 未声明 `branch` 但传入 `--branch`：拒绝。
- 分支键不存在：拒绝。
- `waiting` / `failed` 不接受 `--branch`。
- `failed` 直接终止整个 run。

`next` / 终点节点完成时只上报 `--status completed`，不带 `--branch`。

### 5.2 context.yaml 暴露可选分支键

分支节点的 `context.yaml` 带上可选分支键列表，供节点技能读取：

```yaml
branches:
  - approved
  - revise
```

非分支节点的 `branches` 为空数组。节点技能只能从 `context.yaml` 获取分支键，
不得在工作流之外维护另一套清单。

## 6. 状态模型

### 6.1 节点状态

```text
pending | running | waiting | completed | failed | skipped
```

- `skipped` 是终态，非失败，不产生产物，不进入最终产物汇总，不参与失败判定。

### 6.2 节点运行状态字段

分支节点完成后记录所选分支键：

```ts
interface NodeRunState {
  status: NodeStatus;
  attempt: number;
  started_at?: string;
  finished_at?: string;
  outputs: Record<string, ArtifactState>;
  question?: string;   // waiting
  error?: string;      // failed
  branch?: string;     // 分支节点所选分支键
}
```

示例：`review` 选择 `approved` 后

```json
{
  "review":          { "status": "completed", "branch": "approved" },
  "build":           { "status": "pending" },
  "fix_requirements":{ "status": "skipped" }
}
```

- `branch` 只记录在分支节点上。
- 跳过原因不写入 run.json，可由控制图与节点状态推导。

### 6.3 run.json 不新增边表

边死活全部从节点状态推导（§3.2），run.json 只保存节点状态与所选分支键，
断点续跑时重新推导即可，无需持久化额外结构。

## 7. 数据依赖安全校验（支配关系）

数据依赖废弃声明后，必须静态保证「节点执行时，它引用的上游产物一定已生成」。

规则：构造虚拟 START 连接所有无入边节点，在控制图上计算**支配树（dominators）**。
对每个节点 `N` 的每个数据依赖 `D`（从 `inputs` 推导），要求 **`D` 支配 `N`**——
从 START 到 `N` 的每条路径都经过 `D`。

- 含义：只要 `N` 会执行，让它 live 的那条路径必经过 `D`，故 `D` 必然已 `completed`、
  产物必然存在。
- 违例报错：`Node "N" input references output of "D", which may be skipped or run after N`。

该校验取代 V1 中「route 目标必须出现在 needs 里」「分支目标互不可达」「直接后继必须
落在某条 route 子图内」等一系列 ad-hoc 检查，更通用也更少。

### 7.1 分支汇合节点不能硬依赖分支产物

分支汇合节点（XOR-join）不能硬引用某条分支的产物——该分支可能被跳过，不满足支配。
应引用「无论走哪条分支都保证已执行」的节点产物（例如分支源之前的公共节点），
或在模板中按可空语义处理（§8）。

## 8. 输入解析

运行时 `resolveInputs` 规则：

- `${nodes.<id>.outputs.<name>}` 解析为该产物的绝对路径。
- 被跳过节点的精确产物引用解析为 `null`。
- 未跳过但缺少已声明产物，视为错误。
- 跳过产物嵌入普通字符串时直接报错，避免生成半截路径。

```yaml
inputs:
  approved_build: ${nodes.c2.outputs.build_report}
  revised_build: ${nodes.d1.outputs.build_report}
# 选择 approved 后：
#   approved_build: /.../nodes/c2/output/build-report.md
#   revised_build: null
```

> 「解析为 null」只适用于作者显式接受可空的场景；恒定依赖应始终落在支配 `N` 的节点上，
> 由 §7 校验保证。

## 9. 节点上下文（context.yaml）

写给节点技能的上下文字段：

```ts
interface NodeContext {
  run_id: string;
  workflow: string;
  workflow_description?: string;
  node: { id: string; name?: string; skill: string };
  workspace_root: string;
  output_directory: string;
  inputs: Record<string, unknown>;
  outputs: Record<string, OutputSpec>;
  branches: string[];   // 可选分支键；非分支节点为空数组
}
```

相对 V1：移除 `routes`，新增 `branches`。其余字段保持。

## 10. 业务结果与运行失败

- 业务分叉用 `completed + --branch`。
- 运行失败用 `failed`，仅限：节点无法执行 / 无法写入声明产物 / 不可恢复的技术错误。
- `failed` 直接终止整个 run，不自动切换分支。

```yaml
- id: verify
  branch:
    passed: finish
    rework: fix_build
```

```bash
advance ... --status completed --branch rework   # 验收未过但验证本身成功
```

## 11. 重试规则

- 重试分支节点时清除其 `branch`，并重置其全部下游（沿控制图正向可达）的节点状态与产物。
- 重新选择分支键后，未选中分支的子图重新变为 `skipped`。
- 不允许直接重试当前为 `skipped` 的节点；要走另一条分支，须重试对应分支节点并重选。
- 重试已选分支内的节点时，保留未选分支的 `skipped`。
- 重试汇合节点时，上游 `completed` 与 `skipped` 都视为稳定前置状态。
- 下游集合用控制图正向边计算。

## 12. 配置校验（加载期）

1. 每节点至多声明一个 `next` / `branch`。
2. `branch` ≥ 2 条且目标唯一。
3. 所有出边目标节点存在。
4. 分支键合法（`^[a-z][a-z0-9_-]*$`），节点内唯一。
5. 控制图无环（Kahn 拓扑排序成功）。
6. 控制图必须且只能有一个无入边入口节点。
7. 每个数据依赖都支配其消费节点（§7）。
8. inputs 模板仅使用 `params.*` 与 `nodes.<id>.outputs.<name>` 两类表达式。

运行时若上报的分支键非法或前驱状态不满足，返回明确错误，绝不猜测目标。

## 13. 完整示例

```yaml
id: webapp
nodes:
  - id: requirements
    skill: webapp-requirements
    next: review
    outputs:
      spec: { path: spec.md }

  - id: review
    skill: webapp-review
    branch:
      approved: build
      revise: fix
    inputs:
      spec: ${nodes.requirements.outputs.spec}

  - id: fix                       # revise 分支：修订后汇合到 release
    skill: webapp-fix
    next: release
    inputs:
      spec: ${nodes.requirements.outputs.spec}
    outputs:
      revised: { path: revised-spec.md }

  - id: build                     # approved 分支
    skill: webapp-build
    next: test
    inputs:
      spec: ${nodes.requirements.outputs.spec}
    outputs:
      bundle: { path: dist, type: directory }

  - id: test
    skill: webapp-test
    next: release
    inputs:
      bundle: ${nodes.build.outputs.bundle}
    outputs:
      report: { path: test-report.md }

  - id: release                   # XOR-join：approved 路径(test) 或 revise 路径(fix)
    skill: webapp-release
    inputs:
      spec: ${nodes.requirements.outputs.spec}   # requirements 支配 release，恒定可用
    outputs:
      note: { path: release-note.md }
```

### 13.1 执行轨迹（选择 approved）

```text
requirements  completed
review        completed, branch=approved
fix           skipped              (revise 目标，未选中)
build         completed            → build → test 边 live
test          completed            → test → release 边 live
release       completed            (入边: test→release live, fix→release dead → ≥1 live)
```

支配校验：`requirements` 支配所有节点；`build` 支配 `test`（唯一到达路径经过它）；
`release` 只引用 `requirements` 产物（恒定可用），不硬依赖任一分支产物。全部通过。

## 14. 代码改动映射

| 文件 | 改动 |
| --- | --- |
| `engine/src/types.ts` | `nodeDefinitionSchema`：删 `needs` / `routes`，加互斥的 `next` / `branch`（`fork` 见 §17）；`nodeContextSchema`：删 `routes`，加 `branches`；`nodeRunStateSchema`：`route` → `branch` |
| `engine/src/workflow/graph.ts` | 重写：successors（本期仅 `next` / `branch`）/ incoming、Kahn 拓扑、支配校验、`downstreamNodes` 走正向边；删除 `branchScopes` / `branchConvergenceDecisions` / `analyzeBranches` 及可达性缓存 |
| `engine/src/runtime/scheduling.ts` | 使用单当前节点模型：`nextNodeAfter` 直接解析 `next` / `branch[key]`；`skipUnselectedBranches` 从未选分支入口局部传播 skip；`nodeToContinue` 处理断点续跑；删除全图 `nextExecutableNode` 扫描 |
| `engine/src/workflow/inputs.ts` | 新增 `dataDependencies(inputs)` 提取器；`resolveInputs` 不变 |
| `engine/src/runtime/execution.ts` | `prepareNode` 的 context 由 `branch` 推导 `branches`；`recordNodeReport` 记录 `branch` |
| `engine/src/runtime/reports.ts` | 校验分支键改为按 `node.branch`；`route` 相关改 `branch` |
| `engine/src/engine.ts` | `retryRun` 下游计算改走正向控制边；报错文案更新 |
| `engine/src/runtime/contracts.ts` | `AdvanceOptions.route` → `branch` |
| 节点技能模板 / `AGENTS.md` | `routes` 概念 → `branch`；说明「无 needs，数据依赖来自 inputs」 |

`state.ts`（createRunState）、run.json 读写、waiting / failed 流程不变。

## 15. 非目标

- 本期不实现 `fork` 并行；未来扩展所需的执行前沿改造见 §17。
- 真并发执行（多节点同时在跑）不在 V2 规划内。
- 条件表达式或自动读取业务产物来选择分支（仍由节点运行时决定并上报）。
- 节点失败后自动切换分支。
- 返回上游或任意循环（控制图禁止成环）。
- 运行时动态计算出边目标。

## 16. 验收用例

1. `next` / `branch` 互斥校验：同时声明两个即报错。
2. `branch` 目标唯一性、分支键合法性校验。
3. 控制图成环在加载期被拒绝。
4. 数据依赖不满足支配关系时加载期报错。
5. 线性链按声明路径执行。
6. 两条分支 `next` 到同一汇合点：被选分支完成、未选分支跳过后汇合点执行（多入边 + 只等 live）。
7. `branch` 选一条后，另一条入口及其独占子图全部 `skipped`。
8. 未选分支仅跳过入口、尚未传播到后续节点时，汇合点继续等待。
9. 跳过节点的精确产物引用解析为 `null`；嵌入字符串时报错。
10. 重试分支节点重置其全部正向下游，并重新传播 `skipped`。
11. 直接重试 `skipped` 节点被拒绝。
12. 分支节点上报非法 / 缺失分支键被拒绝；非分支节点携带分支键被拒绝。
13. 嵌套分支（分支内再 `branch`）只激活完整命中的路径。

## 17. fork 扩展位（后期新增）

`fork` 本期不实现。控制图、边死活和汇合判定可以复用，但当前调度器采用单当前节点模型，
引入 `fork` 时需要增加“当前完成节点产生多个直接后继”的执行前沿状态：

1. schema（`types.ts`）增加互斥字段 `fork: 节点 id 数组（≥ 2，唯一）`。
2. `successors(node)` 增加分支：`fork → fork`，作为并列的 live 出边（§3.1）。
3. 加载校验增加 `fork` 长度与目标唯一性检查（§12.2）。
4. 调度从单后继扩展为多个后继，并持久化尚未执行的就绪分支，或在恢复时从节点状态重建
   该执行前沿。

**边死活（§3.2）、汇合规则（§4）、支配校验（§7）、节点状态（§6）可以复用**；
变化集中在调度器如何保存和恢复多个活跃后继。

示例：

```yaml
- id: build
  skill: webapp-build
  fork: [test, docs]        # test 与 docs 都执行

- id: test
  skill: webapp-test
  next: release

- id: docs
  skill: webapp-docs
  next: release

- id: release               # AND-join：等 test 与 docs 都 live
  skill: webapp-release
  inputs:
    report: ${nodes.test.outputs.report}
    site: ${nodes.docs.outputs.site}
```

此时 `test` 与 `docs` 都支配 `release`（唯一到达路径都经过它们），故 release 可
硬引用两者产物，支配校验通过。
```
