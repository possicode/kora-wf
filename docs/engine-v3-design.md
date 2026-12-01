# Kora WF Engine v3 方案

> 状态：已实施，是 engine 的唯一规范。本方案是全新重构，不兼容 v2 的 run.json，不做迁移。

## 0. 摘要

v3 只改一件根本的事：**run 状态从「按节点 id 存一份可改写的状态」改为「只追加的执行时间线」**。
其余改动都是它的推论或顺手收紧的边界。

| 维度 | v2 | v3 |
| --- | --- | --- |
| 状态模型 | `nodes[id]` 可改写 + `current_node_id` + `revision` + `RunStatus` | `steps[]` 只追加；当前节点、run 状态、ticket 全部派生 |
| 控制图 | 必须无环；入口靠「无入边」推断 | 允许循环；入口 = 第一个节点；校验「可达 + 可终止」 |
| 调度 | 边死活 / 就绪 / 跳过级联（约 230 行） | `next(node, branch)` 纯函数（约 10 行） |
| 重试 | 删除目标及下游的状态和产物 | 时间线回退：旧 step 标记 superseded，保留在磁盘 |
| 用户回答 | 只存在对话里，engine 不知道 | `answer` 命令落盘，写进 context.yaml |
| 产物引用 | 只有必需引用（支配校验） | 必需引用 + 可选引用 `?`（可空，支撑循环反馈与可选产物） |
| 工作流版本 | 每次重新加载 YAML 比哈希，改一个字就无法续跑 | `start` 时快照，续跑只读快照 |
| 工作流来源 | 只能放在 `kora-wf/workflows/` | 不变，仍只从 `<kora-wf 技能目录>/workflows/` 读取 |
| 执行者 | engine 检查 `../<skill>/SKILL.md` | `skill` 对 engine 不透明，存在性由宿主注入的钩子检查 |
| `id == skill` | 文档强制 | 取消；`id` 是实例，`skill` 是类型，同一技能可复用 |
| 并发 | 无锁 | 写命令持有 run 级文件锁 |
| 错误 | `{ error: string }` | `{ error: { code, message } }` |

## 1. 目标与边界

### 1.1 目标

- **极简**：engine 只有三件事——校验工作流定义、调度下一个节点、校验节点产物。
- **通用**：engine 不理解任何业务；不认识 skill 的存放方式；不认识具体 agent 宿主。
- **可延展**：循环、可选产物、新的产物类型、新的工作流来源都不需要改状态模型；
  未来的 `fork` 只改调度，不改协议。
- **可读**：决策全部是纯函数，IO 只在命令的两端；每个命令读下来是固定的六步。

### 1.2 engine 做什么 / 不做什么

做：

- 加载并严格校验 workflow YAML（遵循「YAML 严格、agent 上报宽松」原则）。
- 根据时间线和节点上报决定下一个节点，交给 agent。
- 校验节点声明的产物存在且合格。
- 持久化时间线，支持中断续跑、等待用户回答、从任意已执行节点重试。

不做：

- 不执行节点、不解释节点内容、不评估分支条件（分支由节点选择）。
- 不管理 skill 的安装和查找。
- 不做真正的并发执行、定时、跨 run 依赖。

## 2. 核心概念

- **Workflow**：一份 YAML 定义的有向图，节点 + 出边 + 输入模板 + 产物声明。
- **Run**：一次执行实例，持有工作流快照、参数和时间线。
- **Step**：节点的一次执行。同一节点在循环或重试中可以有多个 step。每个 step 有独立目录。
- **时间线（timeline）**：`steps` 数组，只追加。
- **有效时间线（active timeline）**：去掉被重试回退作废（`superseded_by`）的 step 后剩下的部分。
  所有派生和输入解析只看有效时间线。
- **head**：有效时间线的最后一个 step。run 当前在做什么完全由 head 决定。
- **ticket**：head 的交接凭证 `"<seq>.<answers>"`，agent 上报 / 回答时原样带回，用于拒绝过期调用。

## 3. Workflow YAML

### 3.1 示例（webapp，加入验收返工循环）

```yaml
id: webapp
description: 从碎片需求开始，确认方案并构建和验收一个 0-1 WebApp

params:
  project_dir:
    default: ./app
    description: WebApp 项目根目录

nodes:
  - id: requirements                     # 第一个节点即入口
    skill: webapp-requirements           # id 与 skill 不再要求同名
    next: solution
    inputs:
      project_dir: ${params.project_dir}
    outputs:
      requirements: { path: requirements.md }
      fragments: { path: fragments, type: directory }
      open_questions: { path: open-questions.md, required: false }

  - id: solution
    skill: webapp-solution-review
    branch:
      frontend: frontend
      backend: backend
    inputs:
      requirements: ${nodes.requirements.outputs.requirements}
      fragments: ${nodes.requirements.outputs.fragments}
      project_dir: ${params.project_dir}
    outputs:
      solution: { path: solution.md }

  - id: backend
    skill: webapp-backend-implementation
    next: frontend
    inputs:
      solution: ${nodes.solution.outputs.solution}
      project_dir: ${params.project_dir}
    outputs:
      backend_report: { path: backend-report.md }

  - id: frontend
    skill: webapp-frontend-implementation
    next: verify
    inputs:
      solution: ${nodes.solution.outputs.solution}
      project_dir: ${params.project_dir}
      # 可选引用：首轮为 null，返工轮拿到上一次验收报告
      verification: ${nodes.verify.outputs.verification?}
    outputs:
      frontend_report: { path: frontend-report.md }

  - id: verify
    skill: webapp-verify
    branch:
      passed: $end                       # 分支可以直接结束 run
      rework: frontend                   # 回边：形成循环
    inputs:
      solution: ${nodes.solution.outputs.solution}
      frontend_report: ${nodes.frontend.outputs.frontend_report}
      project_dir: ${params.project_dir}
    outputs:
      verification: { path: verification.md }
```

### 3.2 字段

根：

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `id` | 是 | `^[a-z][a-z0-9-]*$`，与文件名一致 |
| `description` | 否 | 用于 `choose` 展示 |
| `params` | 否 | 同 v2：`default` / `required` / `description`，`default` 与 `required: true` 互斥 |
| `nodes` | 是 | 至少一个；**第一个节点是入口** |

节点：

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `id` | 是 | 实例名，`^[a-z][a-z0-9_-]*$`，工作流内唯一 |
| `name` | 否 | 展示名 |
| `skill` | 是 | 执行者名称，对 engine 不透明 |
| `next` | 否 | 单一后继节点 id |
| `branch` | 否 | `分支键 → 节点 id 或 $end`，至少两项；与 `next` 互斥 |
| `max_visits` | 否 | 正整数；有效时间线上最多执行几次，见 §3.3 |
| `inputs` | 否 | 任意 JSON 值，字符串中可含模板引用 |
| `outputs` | 是 | `产物名 → { path, type = file, required = true }` |

`next` 和 `branch` 都不写的节点是终点。`$end` 是保留目标，只允许出现在 `branch` 中
（`next: $end` 与不写等价，为避免两种写法，直接禁止）。

v2 的「branch 目标必须互不相同」规则取消：它只服务于跳过级联，v3 没有跳过。

### 3.3 控制流

- **入口**：`nodes[0]`。有了循环之后，「无入边的节点」不再可靠（入口本身可能在环上），
  显式约定比推断更易读。
- **后继**：节点完成后，`next` 或 `branch[上报的分支键]`；为 `$end` 或无出边则 run 成功结束。
- **循环**：任何回边都合法。是否继续循环由节点通过分支键决定。
- **循环上限**：节点可声明 `max_visits`。自动调度要派发该节点时，若它在有效时间线上的
  step 数（含失败的）已达上限，派发产生一个 failed step，run 进入 `run_failed`。
  `retry` 是用户的显式决定，不受上限限制；之后再次自动派发时重新计数，已达上限仍会被拦下，
  因此每次 retry 只多放行一次。不写则不限。
- **汇合**：多个前驱指向同一节点无需任何声明。单游标执行下，到达即执行。

### 3.4 输入引用

两种引用，语法只差一个 `?`：

| 写法 | 含义 | 加载期要求 | 运行时 |
| --- | --- | --- | --- |
| `${params.<name>[.<path>...]}` | 必需参数 | 参数已声明，且 `required: true` 或有 `default` | 嵌套路径不存在 → 派发失败 |
| `${params.<name>[.<path>...]?}` | 可选参数 | 参数已声明；必须是整串引用 | 不存在 → `null` |
| `${nodes.<id>.outputs.<name>}` | 必需产物 | 节点与产物已声明；产物 `required`；不是自身；**被引用节点支配消费节点** | 取有效时间线上该节点最近一次 completed step 的产物路径 |
| `${nodes.<id>.outputs.<name>?}` | 可选产物 | 节点与产物已声明；**可以是自身**；必须是整串引用 | 同上；没有则 `null` |

- 「支配」在有环图上同样成立：从入口到消费节点的每条路径都经过被引用节点，
  所以消费节点被派发时，被引用节点一定在有效时间线上完成过。必需引用因此永远可解析。
- 可选引用统一解决三类需求：循环中的反馈（`frontend` 引用 `verify`）、可选产物、
  节点引用自己上一次的产出（增量修改）。
- 可选引用只能整串出现（`key: ${...?}`），因为它可能为 `null`，嵌进字符串没有合理结果；
  加载期直接拒绝。
- 引用 `required: false` 的产物必须用 `?`，加载期检查。

### 3.5 加载期校验清单

按顺序，任一失败即 `workflow_invalid`：

1. YAML 结构（strictObject，未知字段报错）、标识符、产物路径相对且不越界、同节点产物路径不重叠。
2. 节点 id 唯一；`next` / `branch` 目标存在（或 `$end`）。
3. 所有节点从入口可达。
4. 所有节点都能到达终点（无出边节点或 `branch` 含 `$end` 的节点）——保证不存在只能空转的环。
5. 每处模板引用满足 §3.4 的加载期要求。
6. 宿主注入了 `skillExists` 钩子时，每个 `skill` 都存在（只在 `start` 时检查）。

### 3.6 工作流来源与快照

- 工作流只从 `<kora-wf 技能目录>/workflows/<id>.yaml` 读取，即安装器装入的位置
  （项目级 `.agents/skills/` 或用户级 `~/.agents/skills/`）。
- 工作流目录由 `bin.ts` 组装后经 `EngineEnv.workflowDir` 传入，engine 内部不拼路径。
- `choose` 列出全部工作流，返回值带 `source` 字段（YAML 文件路径）。
- `start` 把解析后的工作流写入 run 目录的 `workflow.json`；之后所有命令只读快照，
  不再依赖工作流目录，也不再需要哈希比较。改 YAML 只影响新 run。

## 4. 运行状态

### 4.1 run.json

```json
{
  "schema": 3,
  "run_id": "20261201-093000Z-webapp-3fa9c1",
  "workflow_id": "webapp",
  "workspace_root": "/Users/me/project",
  "params": { "project_dir": "./app" },
  "created_at": "2026-12-01T09:30:00.000Z",
  "steps": [
    {
      "seq": 1, "node": "requirements", "status": "completed",
      "started_at": "...", "finished_at": "...",
      "interactions": [{ "question": "你想做什么？", "answer": "一个记账应用" }],
      "outputs": { "requirements": { "path": "/abs/.../requirements.md", "type": "file" } }
    },
    { "seq": 2, "node": "solution", "status": "completed", "branch": "frontend", "...": "..." },
    { "seq": 3, "node": "frontend", "status": "failed", "error": "...", "superseded_by": 4 },
    { "seq": 4, "node": "frontend", "status": "running", "started_at": "..." }
  ]
}
```

Step 字段：

| 字段 | 说明 |
| --- | --- |
| `seq` | 从 1 连续递增 |
| `node` | 节点 id |
| `status` | `running` / `waiting` / `completed` / `failed` |
| `started_at` / `finished_at` | 时间戳；`finished_at` 只在 completed / failed 时有 |
| `interactions` | `[{ question, answer? }]`，只追加 |
| `outputs` | 只在 completed 时记录（绝对路径 + 类型） |
| `branch` | 分支节点 completed 时记录 |
| `error` | failed 时记录 |
| `superseded_by` | 被重试回退作废时，记录发起回退的那个 step 的 seq |

`workspace_root` 在 `start` 时记录一次，之后不随调用时的 cwd 变化。

### 4.2 派生量（全部是纯函数，不落盘）

| 派生量 | 定义 |
| --- | --- |
| 有效时间线 | `steps.filter(s => s.superseded_by === undefined)` |
| head | 有效时间线最后一个 step |
| run 状态 | head 为 running / waiting → `active`；failed → `failed`；completed → `succeeded` |
| ticket | `"<head.seq>.<head 已回答的 interaction 数>"` |
| 节点最新产物 | 有效时间线中该节点最后一个 completed step 的 `outputs` |
| run 汇总产物 | 每个节点最新产物，键 `<节点id>.<产物名>` |

v2 的 `status`、`current_node_id`、`revision`、`attempt` 全部删除：它们都能从时间线得到，
存下来只会制造不一致。

### 4.3 不变量（加载时检查，违反即 `run_corrupted`）

1. `steps` 非空，`seq` 从 1 连续。
2. `superseded_by` 指向一个更大的、存在的 seq。
3. 有效时间线中，除 head 外的 step 都是 `completed`。
4. head 为 `completed` 时，它的后继必须是终点（否则说明「完成」与「派发下一个」没有在同一次提交里写入）。

不变量 4 成立的前提是：**每个命令最多提交一次 run.json**，节点完成和下一个 step 的创建在同一次写入里。
这消除了 v2 中「当前节点已完成但下一个还没交接」的中间态及其两处特判。

### 4.4 磁盘布局

```text
<工作目录>/.workflow/
  runs/<run_id>/
    run.json
    workflow.json                  工作流快照
    run.lock                       写命令期间存在
    steps/
      001-requirements/
        context.yaml
        output/
      002-solution/
        ...
```

- 每个 step 一个新目录，永不复用、永不删除。
  v2 的 `outputs: reset | keep` 选项随之消失：新 step 就是新目录，同一 step 的等待与回答共用目录。
- 根目录为执行命令时所在工作目录下的 `.workflow/`，不支持覆盖；该目录不提交到仓库。

## 5. 协议

### 5.1 命令

```bash
run.mjs choose
run.mjs start    <workflow> [--param key=value]...
run.mjs continue <run-id>
run.mjs advance  <run-id> --ticket <t> --status completed|waiting|failed \
                 [--branch <key>] [--question <text>] [--error <text>]
run.mjs answer   <run-id> --ticket <t> --text <answer>
run.mjs retry    <run-id> --node <node-id>
```

CLI 解析沿用现有原则：未知选项、多余参数、与当前状态无关的字段一律忽略；
需要的字段严格校验（`waiting` 必须有 `question`，`failed` 必须有 `error`，ticket 必须匹配，
重复 `--param` 报错）。

### 5.2 返回

所有返回都是单个 JSON 对象，`action` 决定 agent 的下一步。

```jsonc
// 交接节点：execute_node / request_input 共用这些字段
{
  "action": "execute_node",
  "run_id": "...",
  "node_id": "verify",
  "skill": "webapp-verify",
  "ticket": "5.0",
  "context_path": ".../steps/005-verify/context.yaml",
  "output_directory": ".../steps/005-verify/output",
  "next": {                                  // 下一步子命令模板，见下文
    "completed": ["advance <run-id> --ticket 5.0 --status completed --branch passed",
                  "advance <run-id> --ticket 5.0 --status completed --branch rework"],
    "waiting": "advance <run-id> --ticket 5.0 --status waiting --question \"<问题>\"",
    "failed":  "advance <run-id> --ticket 5.0 --status failed --error \"<原因>\""
  }
}

// request_input 额外带 question，next 只有 answer
{ "action": "request_input", "...": "...", "question": "是否需要登录功能？",
  "next": { "answer": "answer <run-id> --ticket 5.0 --text \"<用户原话>\"" } }

// 终态
{ "action": "run_succeeded", "run_id": "...", "outputs": { "verify.verification": { "path": "...", "type": "file" } } }
{ "action": "run_failed", "run_id": "...", "node_id": "frontend", "error": "...", "outputs": { } }

// 列表
{ "action": "choose_workflow", "workflows": [{ "id": "webapp", "description": "...", "params": { }, "source": "..." }] }
```

`run_failed.outputs` 只汇总各节点最新的 completed 产物；失败 step 的半成品留在它的
`output_directory` 里，路径可由 `node_id` 对应 step 推出，不再塞进状态。

`next` 是下一步子命令模板，属于返回协议，由 `engine/respond.ts` 与返回值一同生成：

- 不含脚本路径，由驱动技能自行拼接 `node "<skill-dir>/scripts/run.mjs"`；engine 只认子命令语法，不感知宿主约定。
- 确定部分直接填入：`run_id`、`ticket`、合法分支键（均由 engine 生成或经 YAML 校验，不含空白与引号）。
  `ticket` 与模板同次生成，必然是当前 step 的值。
- 需要判断的部分留给 agent：选哪个 status / 分支，以及 `"<问题>"`、`"<原因>"`、`"<用户原话>"`
  三个占位符的文本，引号转义由 agent 负责。
- `completed` 恒为数组：无分支一条，有分支每个分支一条。
- `run_succeeded`、`run_failed`、`choose_workflow` 不带 `next`（`retry` 由用户决定）。

### 5.3 context.yaml

```yaml
run_id: 20261201-093000Z-webapp-3fa9c1
workflow: webapp
node: { id: frontend, name: 前端代码实现, skill: webapp-frontend-implementation }
step: 4
workspace_root: /Users/me/project
output_directory: /Users/me/project/.workflow/runs/.../steps/004-frontend/output
inputs:
  solution: /Users/me/project/.workflow/runs/.../steps/002-solution/output/solution.md
  project_dir: ./app
  verification: null
outputs:
  frontend_report: { path: frontend-report.md, type: file, required: true }
branches: []
interactions:
  - { question: 是否需要深色模式？, answer: 不需要 }
```

`answer` 会重写当前 step 的 context.yaml，保证节点技能从文件里就能看到完整问答，
不依赖对话上下文。

### 5.4 错误

```json
{ "error": { "code": "stale_ticket", "message": "Stale ticket for run ...: current is 4.1, got 4.0" } }
```

| code | 含义 |
| --- | --- |
| `invalid_input` | 参数 / 上报格式错误、分支键不属于该节点、缺必需参数 |
| `not_found` | 工作流、run、节点不存在 |
| `stale_ticket` | ticket 与 head 不一致 |
| `invalid_state` | 当前状态不允许该操作（如对 waiting 的 step `advance`、对 running 的 step `answer`、retry 未执行过的节点） |
| `workflow_invalid` | 工作流定义校验失败 |
| `run_corrupted` | run.json / 快照 / 已记录产物不可信，或违反不变量 |
| `run_locked` | 另一个命令正在写这个 run |
| `internal` | 引擎未预期的异常（IO 错误、引擎缺陷） |

错误与 `run_failed` 的分界沿用 v2 的判断（迁移进 `protocol/errors.ts` 的注释）：

1. 调用本身无效或过期 → 抛错，不动状态。
2. run.json、快照或已记录产物已不可信 → 抛错（`run_corrupted`），不动状态。
3. 都不是，是 run 自己走不下去（节点上报 failed、产物不合格、派发时输入无法解析）→
   写入一个 failed step，返回 `run_failed`。

### 5.5 驱动技能（kora-wf SKILL.md）随之变化

- 记录 `ticket` 代替 `node` + `revision`。
- `advance` / `answer` 不再自己拼：从返回的 `next` 中选一条、填占位符后执行；技能中删去这两个命令的语法
  与「ticket 原样使用」规则，保留 status 选择、业务分支、禁止代答等判断规则。
- `request_input` 后：展示问题、结束本轮；用户回答后调用 `answer`，按返回的 `execute_node` 继续。
  删除「拿到回答后直接重做节点、不要 continue」这条规则。
- 命令错误按 `code` 原样报告。

## 6. 命令语义

每个写命令都是同一个形状：**加锁 → 加载 → 校验调用 → 收集事实（IO）→ 计算事件（纯）→ 落盘 → 生成返回（纯）**。

### start

1. 按搜索路径加载工作流并校验（§3.5）；调用 `skillExists` 钩子。
2. 解析参数。
3. 新建空时间线，对入口节点做「派发规划」（见下）。
4. 写 `workflow.json`、step 目录，提交 run.json。

### 派发规划（start / advance / retry 共用）

0. 节点声明了 `max_visits` 且已达上限 → 产生一个 failed step（retry 发起的派发跳过此检查）。
1. 解析节点 inputs（纯函数，从有效时间线取值），收集被引用的产物路径。
2. 检查被引用产物仍然存在且类型正确（IO）。不合格 → `run_corrupted`；
   用户可以 `retry` 产出它的节点来修复，不必新开 run。
3. 输入解析失败（嵌套参数路径不存在）→ 产生一个 failed step。
4. 否则产生一个 running step，并生成 context.yaml 内容。

### advance

1. 加锁、加载。run 已是终态 → 直接返回终态结果（宽松原则）。
2. 校验 ticket；head 必须是 `running`（`waiting` 需先 `answer`）。
3. 校验上报：分支节点 completed 必须给出已声明的分支键（纯函数，在任何 IO 之前完成）。
4. 扫描 head 的产物目录（IO）。
5. 计算事件：
   - `waiting` → head 变为 waiting，追加 interaction 问题；
   - `failed` → head failed；
   - `completed` 但产物不合格 → head failed，错误为产物问题汇总；
   - `completed` 且合格 → head completed；后继是节点则追加派发规划的结果，是终点则什么都不加。
6. 写新 step 目录（如有），一次提交 run.json，生成返回。

### answer

1. 加锁、加载；head 必须是 `waiting`，ticket 匹配。
2. 事件：head 变回 running，最后一个 interaction 写入 answer（ticket 随之变化）。
3. 重写 head 的 context.yaml，提交，返回 `execute_node`。

### retry

1. 加锁、加载；节点必须在工作流中（`not_found`），且在有效时间线上执行过（`invalid_state`）。
2. 设该节点在有效时间线中最后一个 step 为 `S`：`S` 及其后的所有有效 step 标记 `superseded_by = 新 seq`。
3. 对该节点做派发规划，追加新 step。
4. 提交，返回。

回退的含义是「回到 S 之前的那一刻重新执行该节点」。旧 step 和产物都保留在磁盘上，
但不再参与派生与输入解析，因此不会出现 v2 中「重试后旧的下游产物仍被引用」的问题，
也不需要删除任何东西。重试不受 run 状态限制：失败、成功、进行中的 run 都可以回退。

### continue

只读，不加锁（run.json 原子 rename 保证读到完整文件）：

- 终态 → 终态结果；
- head running → 原样返回 `execute_node`（同一 ticket）；
- head waiting → 原样返回 `request_input`。

v2 中 continue 需要处理的「节点已完成但未交接」「入口未派发」两种中间态，在单次提交下不存在。

### choose

合并各来源的工作流摘要；单个文件解析失败时跳过（与 v2 相同）。

## 7. 产物校验

产物类型做成注册表，每种类型一个文件：

```ts
interface ArtifactKind {
  /** 检查一个已存在的路径是否符合该类型；返回问题描述，合格返回 undefined。 */
  inspect(absolutePath: string, stats: Stats): Promise<string | undefined>;
}

const artifactKinds: Record<ArtifactType, ArtifactKind> = { file: fileKind, directory: directoryKind };
```

- `file`：是文件且非空；`directory`：是目录且至少含一个非空文件（与 v2 相同）。
- `ArtifactType` 枚举在 `protocol/context.ts`（它出现在 context.yaml 与返回值里），YAML schema 与注册表
  都引用它；注册表声明为 `Record<ArtifactType, ArtifactKind>`，枚举加了值而漏注册时编译失败。
- 扫描规则：路径不存在时，`required` 产物记一条问题，可选产物跳过；路径存在则必须通过 `inspect`。
- 派发规划里对被引用产物的复核复用同一个 `inspect`。

## 8. 节点技能契约变化

- 取消「节点 `id` 必须与 `skill` 同名」（`AGENTS.md`、模板同步修改）。
- 技能只按**产物名**描述产物，不再写路径；路径和类型只在 workflow YAML 里声明，
  通过 context.yaml 下发。模板中 `output_name（relative/path，file|directory）` 改为 `output_name`。
- 可选产物用 `required: false` 声明，技能里写「无内容时不产出」，
  不再用「无问题时写 `无`」这类变通。
- 技能通过 context.yaml 的 `interactions` 获取历史问答，通过可选输入获取循环反馈。
- 分支技能的写法不变：说明每个分支键的选择条件，不写分支目标。

## 9. 模块划分

```text
engine/src/
  bin.ts                宿主适配：组装 EngineEnv（数据目录、工作流搜索路径、skillExists），调用 cli
  cli/
    main.ts             注册命令 → 调用 engine → 打印 JSON / 错误
    parse.ts            argv 字段 → protocol 输入（params、report、ticket）
  protocol/
    json.ts             JSON 值类型
    commands.ts         EngineEnv、各命令输入与返回类型、EngineAction
    context.ts          NodeContext（context.yaml 结构）、ArtifactType
    errors.ts           EngineError + ErrorCode，及「错误 vs run_failed」分类说明
  definition/           只关心 YAML，不知道 run 的存在
    schema.ts           zod schema 与类型
    templates.ts        模板表达式解析与替换（纯）
    graph.ts            后继、可达、可终止、支配集（纯）
    validate.ts         §3.5 校验清单（纯）
    params.ts           工作流参数解析（纯）
    source.ts           搜索路径、列表、加载、快照读写（IO）
  run/                  只关心时间线，不知道 YAML 的存在
    schema.ts           run.json schema 与类型
    events.ts           RunEvent 定义
    apply.ts            applyEvent(state, event) → state（纯）
    query.ts            有效时间线、head（headStep）、run 状态、ticket、最新产物（纯）
    invariants.ts       §4.3 不变量 1-3（纯）；不变量 4 需要工作流，由 engine/run.ts 检查
    layout.ts           路径约定（纯）
    store.ts            读写 run.json、原子写、锁（IO）
  artifacts/
    kinds.ts            ArtifactKind 接口与注册表
    file.ts / directory.ts
    scan.ts             按声明扫描输出目录（IO）
  engine/               唯一同时依赖 definition 与 run 的层
    schedule.ts         next(node, branch) → 节点 | END（纯）
    inputs.ts           按有效时间线解析 inputs（纯）
    dispatch.ts         派发规划：解析输入 + 复核产物 + 产生事件与 context
    respond.ts          状态 → 返回值，含 next 子命令模板（纯）
    guards.ts           写命令对 head 的前置检查：ticket、状态（纯）
    run.ts              Run 类型；加载（run.json + 快照 + 一致性）、加锁、一次性提交
    commands/
      choose.ts start.ts continue.ts advance.ts answer.ts retry.ts
```

依赖规则（测试中用导入检查固化）：

```text
protocol      ← 所有层
definition    → protocol
run           → protocol
artifacts     → protocol
engine        → definition, run, artifacts, protocol
cli           → engine, protocol
bin           → cli
```

`definition` 与 `run` 互不依赖：v2 中 `workflow/inputs.ts` 依赖节点运行状态、
`state/artifacts.ts` 用结构类型绕开 `workflow/` 的情况，都通过把输入解析放进 `engine/` 消除。

事件定义（`run/events.ts`）：

```ts
type RunEvent =
  | { type: "step_started"; node: string; at: string }
  | { type: "step_rejected"; node: string; error: string; at: string } // 派发前失败
  | { type: "step_waiting"; question: string }
  | { type: "step_answered"; answer: string }
  | { type: "step_completed"; outputs: StepOutputs; branch?: string; at: string }
  | { type: "step_failed"; error: string; at: string }
  | { type: "rewound"; fromSeq: number };
```

一个命令产出一组事件，`applyEvents` 依次应用后一次落盘。时间戳由调用方放进事件，`applyEvent` 保持纯函数。

## 10. 从 v2 删除或替换的内容

| v2 | v3 |
| --- | --- |
| `NodeStatus.SKIPPED`、`PENDING` | 删除；没执行就没有 step |
| `RunStatus`、`current_node_id`、`revision`、`attempt` | 由时间线派生 |
| `scheduling.ts` 的边死活、就绪、跳过级联、`assertWorkflowSettled`、`assertNodeCanRetry` | `schedule.next()` + retry 的「执行过」检查 |
| 入口按无入边推断、拓扑排序、无环要求 | 入口 = 第一个节点；可达 / 可终止校验 |
| 跳过节点的输入解析为 `null` | 可选引用 `?` |
| `workflow_version` 哈希 | 工作流快照 |
| `validateSkills` 检查 `SKILL.md` | 宿主注入 `skillExists` |
| `DispatchOptions.outputs: reset / keep` | 每个 step 独立目录 |
| `assertRecordedArtifacts` 全量扫描 | 派发时只复核被引用的产物 |
| retry 删除状态与目录 | 时间线回退 |
| `--node` + `--revision` | `--ticket` |
| branch 目标唯一 | 取消 |
| `id == skill` | 取消 |

## 11. 扩展预留（本期不实现）

- **fork（逻辑并行）**：head 从单个 step 扩展为待执行集合（frontier），仍然逐个交给 agent。
  ticket 按 step 区分，协议不变；只有 `schedule` 与 `query` 需要扩展，AND-join 的就绪判定届时再加。
- **更多产物校验规则**：如 `json`（校验能解析并符合 schema）、`markdown`（校验包含必需章节）。
  现有 `file` 类型已可产出任意格式文件，只检查非空；新规则需在 YAML 产物声明中增加配置
  （如 `schema`、`sections`），并让 `ArtifactKind.inspect` 能读到这些配置，再注册到 `artifactKinds`。
- **run 列表**：`runs` 命令按工作区列出进行中的 run，免去用户记 run id。

## 12. 实施计划

已按依赖从叶到根完成以下五步，验收用例由 `engine/tests/` 覆盖：

1. **protocol + definition**：schema（`$end`、`required`、`?` 引用）、graph（可达 / 可终止 / 支配在有环图上）、
   validate、source（搜索路径 + 快照）。
2. **run**：schema、events、apply、query、invariants、store（原子写 + 锁）。
3. **artifacts**：注册表、file、directory、scan。
4. **engine + cli + bin**：schedule、inputs、dispatch、respond、六个命令；删除 v2 的 `core/`、`state/`、`workflow/`。
5. **技能与文档**：更新 `kora-wf/SKILL.md`、节点模板、`AGENTS.md`、webapp YAML 与五个节点技能；
   删除 v1 / v2 / 条件结构改造三份旧方案与 `kora_wf_full_flow_concise.html`，本文成为唯一规范。

### 验收用例

- 线性工作流从 start 到 run_succeeded。
- 分支选择后只执行选中路径；`branch` 指向 `$end` 直接成功。
- 循环：verify 选择 rework 回到 frontend，frontend 的可选输入拿到上一轮 verification；首轮为 `null`。
- 循环上限：节点达到 `max_visits` 后再被派发 → run_failed；retry 该节点放行一次，之后再达上限仍被拦下。
- waiting → answer → completed，context.yaml 中能看到问答；换会话 `continue` 重放问题。
- 过期 ticket 的 advance / answer 被拒绝，状态不变。
- 产物缺失 / 为空 → run_failed；可选产物缺失不影响完成。
- retry 中间节点：其后的 step 被标记 superseded，下游重新执行时只引用新产物；旧目录仍在。
- 被引用产物被手工删除 → `run_corrupted`；retry 产出节点后恢复。
- 修改工作流 YAML 后，已有 run 仍能 continue（读快照）。
- 锁被存活进程持有时写命令得到 `run_locked`；持有者进程已不存在的残留锁被接管。
- 加载期拒绝：不可达节点、不能到达终点的环、必需引用不支配消费者、可选引用嵌入字符串、
  必需引用指向可选产物、`next: $end`。
- 依赖方向检查：`definition` 与 `run` 不互相导入。

## 13. 已确认的决定

| # | 决定 | 理由 |
| --- | --- | --- |
| 1 | 用 `$end` 作为分支的结束目标 | 否则循环出口要写一个空的终点节点 |
| 2 | 可选引用语法用末尾 `?` | 与「可空」直觉一致，只多一个字符 |
| 3 | 用户回答走独立的 `answer` 命令 | 回答必须落盘，复用 `advance` 会混淆「节点上报」与「用户输入」 |
| 4 | 入口固定为第一个节点 | 不另加 `start` 字段 |
| 5 | 工作流只从 kora-wf 技能目录的 `workflows/` 读取 | 与安装位置一致，只有一个来源 |
| 6 | 循环上限用节点级 `max_visits`，可选；retry 不受限 | 可终止校验只排除强制死循环，排除不了节点反复选回边；超限交给用户决定，retry 即「再给一次机会」 |
| 7 | 删除旧方案文档 | 避免多份规范互相矛盾 |
