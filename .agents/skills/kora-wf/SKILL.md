---
name: kora-wf
description: 通过 `/kora-wf` 运行仓库工作流。按引擎返回的 action 调度，节点内容由节点 skill 决定。
---

# 工作流

## 指令

### 用户指令

只按下表匹配用户消息里的指令行，原样调用对应命令。不解读用户意图，不补参数，
消息中的其他内容不影响选择；多行同时出现时取表中靠前的一项。

| 用户消息 | 调用 |
| --- | --- |
| `/kora-wf` + `run_id: <run-id>` + `retry: <node-id>` | `retry <run-id> --node <node-id>` |
| `/kora-wf` + `run_id: <run-id>` | `continue <run-id>` |
| `/kora-wf` + `workflow: <workflow-name>` | `start <workflow-name>`，每条 `param:` 行追加一个 `--param` |
| `/kora-wf` | `choose` |

`param: <key>=<value>` 只跟在 `workflow:` 后出现，可重复；每行原样取 `param:` 之后去掉首尾空白的整段文本，
作为一个 `--param "<key>=<value>"` 传入，保证引号转义正确，不改写、不补全、不校验值（由引擎校验）。
没有 `param:` 行时不传参数。

命令都以 `node "<skill-dir>/scripts/run.mjs"` 开头，`<skill-dir>` 为本 skill 目录的绝对路径。

`advance` / `answer` 不自己拼，只用最近一次返回的 `next`：`"<...>"` 占位符换成实际文本并保证引号转义正确，
其余部分原样使用，禁止复用旧模板。

### 节点技能内部命令

节点技能不直接执行引擎命令，也不重新执行 `/kora-wf`。当前节点通过本轮已加载的 `kora-wf`
驱动技能提交内部请求；请求必须原样使用下表第一列，不做自然语言意图匹配。由你使用当前 skill
目录拼出完整命令后执行，再把命令结果交给当前节点。

| 节点技能请求 | 驱动技能执行 |
| --- | --- |
| `lint <workflow 路径> [--skills <技能目录>]` | `node "<skill-dir>/scripts/run.mjs" lint <workflow 路径> [--skills <技能目录>]` |

路径含空白时由你按 shell 参数规则引用。`lint` 只读，不创建 run。除表中请求外，节点技能不能要求
驱动技能调用其他 engine 命令。

## 推进规则

- 收到 `execute_node` 必须本轮执行并提交结果；再返回 `execute_node` 就继续执行，禁止中途结束。
- 只有 `request_input`、`run_succeeded`、`run_failed` 或命令错误才能结束本轮。
  任何工具调用的完成信号都不是停止条件。

## 处理返回

### `choose_workflow`

用 AskUserQuestion 让用户从 `workflows` 中选，然后 `start <workflow-name>`，不传参数。`workflows` 为空直接告知没有
可用工作流，禁止臆造。

### `execute_node`

1. 读 `context_path` 指向的文件，用 `skill` 指定的节点 skill 执行且仅执行本节点。文件中：
   - `inputs`：本节点的输入
   - `outputs`：本节点要产出的产物
   - `interactions`：本节点此前提交 `waiting` 后得到的问答，已回答的问题不要再问
2. 产物写入 `output_directory`，路径与类型以 `outputs` 为准，禁止改无关文件。
   节点技能要求创建或更新 kora workflow 节点技能时，必须从当前 skill 目录下的
   `templates/SKILL.md` 复制后替换 frontmatter 与正文。除 `kora-wf` 外，新技能名必须匹配
   `^kw-[a-z][a-z0-9-]*$`，并遵守节点技能契约。
3. 从 `next` 按结果选一条执行：
   - `completed`：必需产物已写入；有多条时每条对应一个分支，必须且只能选一条
   - `waiting`：需要用户回答，把 `"<问题>"` 换成一段用户可读的问题
   - `failed`：把 `"<原因>"` 换成失败原因

   业务分支只能用 `completed` 中对应的那条表达，禁止用 `failed` 代替。

### `request_input`

展示 `question`，结束本轮等用户回答。禁止代替用户回答或提前声称完成。
用户回答后执行 `next.answer`（`"<用户原话>"` 换成用户原话），再按返回的 `execute_node` 继续执行该节点。

### `run_succeeded`

总结并列出 `outputs`，key 形如 `<节点>.<产物名>`。

### `run_failed`

run 已失败。报告 `node_id` 和 `error`，结束本轮。禁止自动重试、`retry` 或切换工作流，
重试只能由用户用 `retry:` 指令发起。

## 命令错误

输出只有 `error` 没有 `action` 的是命令错误，不是节点失败：原样展示 `error.code` 与
`error.message` 并结束本轮。禁止补充处理建议、自动重试、调 `continue` 或重试旧参数。

## 边界

- 引擎命令只由你执行，禁止展示给用户或让用户自己执行
- 节点由你自己执行，禁止派生子 agent 或另起会话
- 禁止跳过或合并节点，顺序以引擎返回为准
