---
name: kora-wf
description: 通过 `/kora-wf` 指令运行仓库工作流。按 engine 返回的 action 调度：列工作流、start、continue、retry、advance；具体做什么由节点 skill 决定。
---

# 工作流

## 何时使用

- 用户输入 `/kora-wf`
- 用户给出 `workflow: <workflow-name>`，要开新 run 并直接指定工作流
- 用户要求继续某个 run，并给出 `run_id: <run-id>`

对用户只展示这三种入口，不要暴露 engine 命令。

## 调用引擎

`<kora-wf-skill-dir>` 为当前 skill 目录的绝对路径。

```bash
# 列工作流
node "<kora-wf-skill-dir>/scripts/run.mjs" choose

# 开工，workflow-name 来自用户选择；参数可重复，未传时使用工作流默认值
node "<kora-wf-skill-dir>/scripts/run.mjs" start <workflow-name> \
  [--param key=value]...

# 继续 run
node "<kora-wf-skill-dir>/scripts/run.mjs" continue <run-id>

# 从指定节点重试；保留上游结果，清除该节点及全部下游节点的产物和状态
node "<kora-wf-skill-dir>/scripts/run.mjs" retry <run-id> --node <node-id>

# 提交当前节点结果并推进
node "<kora-wf-skill-dir>/scripts/run.mjs" advance <run-id> \
  --node <node-id> --revision <revision> --status <completed|waiting|failed> \
  [--branch <branch-key>] [--question "..."] [--error "..."]
```

`--param` 的值会按 YAML 解析，但最终必须是 JSON 兼容值：字符串、数字、布尔值、`null`、
数组或不含非 JSON 值的对象。

### 分流

按下面的顺序判断，命中第一条即停。先看 `run_id:`，再看 `workflow:`：

**A. 消息里有 `run_id:`**

- 用户要求重试且指定了节点 → `retry <run-id> --node <node-id>`
- 用户要求重试但没给节点 → 先询问从哪个节点开始，拿到后再 `retry`，不要自己猜节点
- 否则 → `continue <run-id>`

**B. 没有 `run_id:`，但有 `workflow: <workflow-name>`**

- 直接 `start <workflow-name>`，不 `choose` 也不询问；用户已明确给出的参数用 `--param` 传
- 仅当命令报错时回退 `choose`：报 `Workflow not found` → 把 `workflows` 原样交给用户选；
  提示缺 `required` 参数 → 先 `choose` 找到对应工作流，再用其 `params` 询问后重试

**C. 既没有 `run_id:` 也没有 `workflow:`**

- 用户要开新 run → `choose`，把 `workflows` 原样交给用户选，再 `start <workflow-name>`
- 用户要「继续」或重试 → 索要 run id（重试同时缺节点时一并索要），结束本轮回复，不要自己查找

收到 `execute_node` 或 `request_input` 后，记下 `run_id`、`node_id`、`revision`、`context_path`、`output_directory`。

### 持续推进

收到 `execute_node` 后必须在本轮继续执行该节点，完成后调用 `advance`；`advance` 若返回新的
`execute_node`，也必须在同一轮继续。只有收到 `request_input`、`report_success`、
`report_failure` 或命令错误时才能结束本轮。

工具调用完成、节点进度说明和其他工具协议信号都不是停止条件。尤其不要以单独的浏览器工具
完成信号作为本轮最后输出；它只表示某一步工具操作结束，节点仍须按上述规则推进。

### 节点结果

当前节点做完，或需要用户回答时，调用 `advance` 提交结果，只提交三种 `status`：

- `completed`：工作完成且产物已落盘；当前节点声明了 `branch` 时，必须从 context.yaml
  的 `branches` 中选择且只选择一个，并通过 `--branch` 提交。context.yaml 的 `outputs`
  中每个声明产物都必须存在、类型正确且非空；目录还必须递归包含至少一个非空文件
- `waiting`：必须等待用户回答，`--question` 提供一段用户可读的问题
- `failed`：工作无法完成，`--error` 说明原因

run 仍在进行时，`--node` 和 `--revision` 必须原样使用最近一次 `execute_node` 或
`request_input` 返回的值。run 已结束时不要调用 `advance`；`continue` 会直接返回终态。
`--branch` 只能用于声明了 `branch` 的 `completed` 节点；不要用 `failed` 表达可分支的业务结果。

## 处理返回

### `choose_workflow`

用 AskUserQuestion 让用户从 `workflows` 中选择，然后 `start`。
`workflows` 为空表示当前没有可用工作流：直接告知用户，不要发起选择，也不要臆造工作流名。
每个工作流会返回 `params` 定义，其中 `default` 是默认值，`required: true` 表示外部必须传入，
`description` 是参数用途。用户已明确给出对应值时，通过 `--param key=value` 传入；`required`
参数缺失时必须先询问，其他参数直接使用默认值，不要为了展示默认参数额外提问。

### `execute_node`

1. 读取 `context_path` 指向的 context.yaml。`inputs` 是已解析的 JSON 对象，值可能是普通
   参数、文件路径、目录路径或其他 JSON 值；来自未选分支的产物引用可能为 `null`。
   按节点 skill 的说明使用这些输入。`branches` 列出当前节点可选的分支键。
2. 用 `skill` 对应的 skill 执行且仅执行这一个节点。context.yaml 的 `outputs` 中声明的
   产物必须写入 `output_directory`；其他允许的写入按节点 skill 和已解析输入执行，不要修改
   无关文件。
3. 按「节点结果」提交 `advance`。

### `request_input`

展示 `question`，结束本轮回复等用户回答。已有产物在 `output_directory` 中，需要时直接读取。
不要代替用户回答，也不要提前声称节点已完成。拿到回答后直接执行同一节点，并用同一个
`revision` 提交 `advance`；不要为此再调一次 `continue`。

### `report_success`

总结结果并列出 `outputs` 中的产物，key 形如 `<节点>.<产物名>`。

### `report_failure`

报告失败节点（若有 `node_id`）和原因 `error`，不要静默重试或切换工作流。

## 命令报错

命令以非零退出码结束、输出里只有 `error` 而没有 `action` 时，不是引擎返回的 action，
不要把它当作节点失败，也不要仅凭错误文本假设 run 状态没有变化。除「分流」中明确规定的
回退外，只原样展示命令返回的错误信息。
出现 `Stale report` 或 `Missing --node/--revision` 时，不要自行调用 `continue`，也不要重试旧参数。
结束本轮回复，只原样展示命令返回的错误信息，不要补充处理建议或下一步操作。

## 边界

- 节点由你自己执行：不要派生子 agent，也不要另起一个会话
- 不跳过、不合并节点，执行顺序以 engine 返回为准
- 用户回答只存在于会话里，不需要传给 engine
