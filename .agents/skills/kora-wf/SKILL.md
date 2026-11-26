---
name: kora-wf
description: 通过 `/kora-wf` 运行仓库工作流。按引擎返回的 action 调度：choose、start、continue、retry、advance；节点内容由节点 skill 决定。
---

# 工作流

对用户只暴露三种入口：`/kora-wf`、`workflow: <workflow-name>`、`run_id: <run-id>`。禁止暴露引擎命令。

## 命令

`<skill-dir>` 为本 skill 目录的绝对路径。

```bash
# 列工作流
node "<skill-dir>/scripts/run.mjs" choose

# 开新 run；--param 可重复，未传的用工作流默认值
node "<skill-dir>/scripts/run.mjs" start <workflow-name> [--param key=value]...

# 继续 run
node "<skill-dir>/scripts/run.mjs" continue <run-id>

# 从指定节点重试：清除该节点及其下游节点的产物和状态后重跑
node "<skill-dir>/scripts/run.mjs" retry <run-id> --node <node-id>

# 提交当前节点结果并推进
node "<skill-dir>/scripts/run.mjs" advance <run-id> \
  --node <node-id> --revision <revision> --status <completed|waiting|failed> \
  [--branch <branch-key>] [--question "..."] [--error "..."]
```

## 分流

按顺序判断，命中即停。先看 `run_id:`，再看 `workflow:`。

**A. 有 `run_id:`**

- 重试且给了节点 → `retry <run-id> --node <node-id>`
- 重试但没给节点 → 先问从哪个节点开始，禁止自己猜
- 其他 → `continue <run-id>`

**B. 无 `run_id:`，有 `workflow: <workflow-name>`**

- 直接 `start <workflow-name>`，不 `choose` 不询问；用户给的参数用 `--param` 传

**C. 两者都没有**

- 开新 run → `choose`，把 `workflows` 原样给用户选，再 `start <workflow-name>`
- 继续或重试 → 索要 run id（重试缺节点一并索要），结束本轮，禁止自己查找

## 推进规则

- 收到 `execute_node` 或 `request_input`，立即记下 `run_id`、`node_id`、`revision`、
  `context_path`、`output_directory`。
- 收到 `execute_node` 必须本轮执行并 `advance`；`advance` 再返回 `execute_node` 就继续执行，
  禁止中途结束。
- 只有 `request_input`、`report_success`、`report_failure` 或命令错误才能结束本轮。
  任何工具调用的完成信号都不是停止条件。
- `--node`、`--revision` 必须原样使用最近一次 `execute_node` / `request_input` 返回的值。

### 节点结果

节点做完或需要用户回答时 `advance`，`--status` 三选一：

- `completed`：全部声明产物已写入 `output_directory`；`branches` 非空时必须且只能选一个 `--branch`
- `waiting`：`--question` 写一段用户可读的问题
- `failed`：`--error` 写明原因

业务分支只能用 `completed --branch` 表达，禁止用 `failed` 代替。

## 处理返回

### `choose_workflow`

用 AskUserQuestion 让用户从 `workflows` 中选，然后 `start`。`workflows` 为空直接告知没有
可用工作流，禁止臆造。`required: true` 的参数缺失先问用户；其余用默认值，禁止为展示默认值而提问。

### `execute_node`

1. 读 `context_path`，用 `skill` 指定的节点 skill 按 `inputs` 执行且仅执行本节点；`branches` 是可选分支键。
2. 声明的 `outputs` 写入 `output_directory`，禁止改无关文件。
3. 按「节点结果」`advance`。

### `request_input`

展示 `question`，结束本轮等用户回答。已有产物保留在 `output_directory`。禁止代替用户回答或
提前声称完成。拿到回答后直接重做该节点并 `advance`，不要再调 `continue`。

### `report_success`

总结并列出 `outputs`，key 形如 `<节点>.<产物名>`。

### `report_failure`

节点失败。报告 `node_id`（若有）和 `error`，结束本轮。禁止自动重试、`retry` 或切换工作流，
重试只能由用户发起。

## 命令错误

输出只有 `error` 没有 `action` 的是命令错误，不是节点失败：原样展示并结束本轮。禁止补充
处理建议、自动重试、调 `continue` 或重试旧参数。

## 边界

- 节点由你自己执行，禁止派生子 agent 或另起会话
- 禁止跳过或合并节点，顺序以引擎返回为准
