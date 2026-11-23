---
name: kora-wf
description: 通过 `/kora-wf` 指令运行仓库工作流。按 engine 返回的 action 调度：列工作流、start、continue、rerun、advance；具体做什么由节点 skill 决定。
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

# 从指定节点重跑；同时清除该节点及全部下游节点的产物
node "<kora-wf-skill-dir>/scripts/run.mjs" rerun <run-id> --node <node-id>

# 提交当前节点结果并推进
node "<kora-wf-skill-dir>/scripts/run.mjs" advance <run-id> \
  --node <node-id> --revision <revision> --status <completed|waiting|failed> \
  [--route <route-id>] [--question "..."] [--error "..."]
```

### 分流

按下面的顺序判断，命中第一条即停。先看 `run_id:`，再看 `workflow:`：

**A. 消息里有 `run_id:`**

- 用户要求重跑且指定了节点 → `rerun <run-id> --node <node-id>`
- 用户要求重跑但没给节点 → 先询问从哪个节点开始，拿到后再 `rerun`，不要自己猜节点
- 否则 → `continue <run-id>`

**B. 没有 `run_id:`，但有 `workflow: <workflow-name>`**

- 直接 `start <workflow-name>`，不 `choose` 也不询问；用户已明确给出的参数用 `--param` 传
- 仅当命令报错时回退 `choose`：报 `Invalid workflow name` → 把 `workflows` 原样交给用户选；
  提示缺 `required` 参数 → 用返回的 `params` 询问后重试

**C. 既没有 `run_id:` 也没有 `workflow:`**

- 用户要开新 run → `choose`，把 `workflows` 原样交给用户选，再 `start <workflow-name>`
- 用户要「继续」或重跑 → 索要 run id（重跑同时缺节点时一并索要），结束本轮回复，不要自己查找

收到 `execute_node` 或 `request_input` 后，记下 `run_id`、`node_id`、`revision`、`context_path`、`output_directory`。

### 节点结果

当前节点做完，或需要用户回答时，调用 `advance` 提交结果，只提交三种 `status`：

- `completed`：工作完成且产物已落盘；当前节点声明了 `routes` 时，必须从 context.yaml
  的 `routes` 中选择且只选择一个，并通过 `--route` 提交
- `waiting`：必须等待用户回答，`--question` 提供一段用户可读的问题
- `failed`：工作无法完成，`--error` 说明原因

`--node` 和 `--revision` 必须原样使用最近一次 `execute_node` 或 `request_input` 返回的值。
`--route` 只能用于声明了 routes 的 `completed` 节点；不要用 `failed` 表达可分支的业务结果。

## 处理返回

### `choose_workflow`

用 AskUserQuestion 让用户从 `workflows` 中选择，然后 `start`。
每个工作流会返回 `params` 定义，其中 `default` 是默认值，`required: true` 表示外部必须传入，
`description` 是参数用途。用户已明确给出对应值时，通过 `--param key=value` 传入；`required`
参数缺失时必须先询问，其他参数直接使用默认值，不要为了展示默认参数额外提问。

### `execute_node`

1. 读取 `context_path` 指向的 context.yaml，以及其中 `inputs` 列出的全部文件。
   `inputs` 中来自未选分支的产物可能为 `null`；`routes` 列出当前节点可选的业务分支。
2. 用 `skill` 对应的 skill 执行且仅执行这一个节点，产物只写入 `output_directory`。
3. 按「节点结果」提交 `advance`。

### `request_input`

展示 `question`，结束本轮回复等用户回答。已有产物在 `output_directory` 中，需要时直接读取。
不要代替用户回答，也不要提前声称节点已完成。拿到回答后直接执行同一节点，并用同一个
`revision` 提交 `advance`；不要为此再调一次 `continue`。

### `report_success`

总结结果并列出 `outputs` 中的产物，key 形如 `<节点>.<产物名>`。

### `report_failure`

报告失败节点（若有 `node_id`）和原因 `error`，不要静默重试或切换工作流。

### 重跑节点

只有用户明确指定要重跑的节点时才调用 `rerun <run-id> --node <node-id>`。用户只要求重跑但未指定节点时，
先询问从哪个节点开始。重跑会保留上游结果，并清除目标节点及全部传递下游节点的产物和状态；
不要自行猜测节点，也不要把它用于普通续跑。

## 命令报错

命令以非零退出码结束、输出里只有 `error` 而没有 `action` 时，是命令用法或前置条件不对，不是引擎返回
的 action，run 状态没有变化：修好后重试，不要当作节点失败。
出现 `Stale report` 或 `Missing --node/--revision` 时，先 `continue <run-id>` 拿最新节点和
`revision`，再提交，不要重试旧参数。

## 边界

- 节点由你自己执行：不要派生子 agent，也不要另起一个会话
- 不跳过、不合并节点，执行顺序以 engine 返回为准
- 用户回答只存在于会话里，不需要传给 engine
