---
name: kora-wf
description: 通过 `/kora-wf` 指令运行仓库工作流。壳子只做调度：列工作流、start、advance、continue；具体做什么由工作流节点的 skill 决定。
---

# 工作流

用户输入 `/kora-wf`，或要求运行本仓库中的命名工作流时，使用此 skill。

## 入口

只有两种：

新起一个 run：

```text
/kora-wf
```

继续一个 run：

```text
/kora-wf
run_id: <run-id>
```

`run_id:` 是唯一的技能参数。除此之外的输入都不属于壳子，不要解析、不要转写、不要塞给
engine。

## 你的职责

壳子只做调度：跑 engine 拿清单、开 run、推节点、恢复 run。

- 不解读用户内容，不判断需求该走哪个节点，也不决定工作流参数
- 做什么、问什么、产出什么，全部由当前节点 `node.skill` 决定
- engine 只负责节点顺序、run 状态落盘和产物校验，**节点由你自己执行**：不要调用任何外部
  agent 或子进程去跑节点，也不要另起一个会话

## 分流

先看消息里有没有 `run_id:`：

- 有 → 走「继续」
- 没有 → 走「新起」

## 新起

### 1. 列工作流并让用户选

下文用 `<kora-wf-skill-dir>` 表示当前加载的 kora-wf skill 所在目录。执行前把它替换为该目录
的绝对路径；始终调用当前 skill 自带的 engine，由 engine 自行判断项目级或用户级资源：

```bash
node "<kora-wf-skill-dir>/scripts/run.mjs" choose
```

返回 `action: "choose_workflow"`，`workflows` 是 engine 给出的清单。把清单原样摆给用户选
（用 AskUserQuestion），不要替用户决定，也不要跳过这一步直接 `start`。

### 2. 开工

```bash
node "<kora-wf-skill-dir>/scripts/run.mjs" start <workflow-name>
```

不传参数，全部走工作流声明的默认值。engine 报缺必填参数时，把报错原样交给用户，不要自己
编造参数值。

返回 `action: "execute_node"`，带上 `context_path`、`output_directory`、`run_id` 和 `revision`。
把 `run_id` 和 `revision` 记在会话里：后续 `advance` 要用它们，`continue` 要用 `run_id`。

## 继续

```bash
node "<kora-wf-skill-dir>/scripts/run.mjs" continue <run-id>
```

分两种情况：

- **有节点在等回答**（`current` 状态为 `waiting`）：返回 `request_input`，`summary`、`questions`
  与当初暂停时一致，并带上 `skill`、`context_path`、`output_directory` 和最新的 `revision`。
  `outputs` 按当前磁盘重算，不是暂停时的快照；run 状态和 `attempt` 都不变，产物原样保留。
  把问题摆给用户，拿到回答后**直接执行这个节点**（先读 `context.yaml` 和 `output_directory`
  里已有的产物），再带上这个 `revision` 去 `advance`；不要为了开始执行再调一次 `continue`，
  那只会再次重放同一组问题。
- **没有等待中的节点**：返回 `execute_node`，给出 `context_path`，你可以接着执行当前节点。

「继续」不是重跑：engine 在工作流里找**非终态**的节点接着执行。终态只有 `completed` 和
`failed` 两个，其余状态都算没走完；已 `completed` 的节点保留产物和结论，不会被重做。

接着执行哪个节点由 engine 决定，不要自己判断：

- 有 `current.node` 就接着执行它；如果这个节点在等回答，`continue` 会重放问题而不是返回
  `execute_node`（见上一条）
- 否则按拓扑序取第一个非终态的可执行节点：`pending` 且全部 `needs` 已完成，或已开始但没走完的
- 继续不会清理任何产物：`output_directory` 里上次已产出的文件原样保留，从停下的地方接着做；
  下游节点本来就还没开始

一个非终态节点都找不到时，直接返回终态，不当成错误：

- run 已 `completed` → `report_success`
- run 已 `failed`（和 `completed` 一样是终态）→ `report_failure`

- `run-id` 不存在 → `error`，不要当成节点失败
- 不要为了继续去改 `run.json`，也不要绕过 engine 自己执行节点

## 执行节点的三步循环

### 1. 读上下文

读取 `context_path` 指向的 context.yaml，以及其中 `inputs` 列出的全部文件。

### 2. 执行这一个节点

使用 context 里 `node.skill` 对应的 skill，执行且仅执行这一个节点，产物只写入
`output_directory`。不要写任何结果文件，节点结果在交付时随 `advance` 一起提交。

节点结果只有三个 `status`：

- `completed`：工作完成且已提交产物；engine 校验通过前不得视为最终成功。
- `waiting`：必须等待用户回答；`questions` 不得为空。
- `failed`：工作无法完成；`summary` 必须说明原因。

engine 必须校验全部必需产物；缺失任意一项即判节点失败。写 `completed` 前必须确认产物已落盘。

### 3. 交付

```bash
node "<kora-wf-skill-dir>/scripts/run.mjs" advance <run-id> \
  --node <node-id> --revision <revision> \
  --status completed --summary "一句话结论"
```

- `--node` 和 `--revision` 必须原样使用最近一次 `execute_node` 或 `request_input` 返回的值；
  对不上会被判为 stale report 并拒绝，run 状态不变
- `waiting`：用 `--question "..."` 至少给出一条问题，可重复传多个 `--question`
- `failed`：`--summary` 必须说明原因

engine 把汇报写入 `run.json` 的 `current`，校验产物，然后返回下一个 `execute_node`（带新的
`revision`）或终态动作。重复第 1、2 步直到结束。每次执行都要用最新返回的 `revision`，不要复用
上一轮的。

## 处理返回

- `action: "choose_workflow"`：把清单给用户选，然后 `start`
- `action: "execute_node"`：执行这个节点
- `action: "request_input"`：用返回的 `skill` 加载对应技能，把 `summary` 和全部 `questions`
  展示给用户，然后停止并等待回答。不得代替用户回答，也不得提前声称节点已完成。拿到回答后
  继续执行同一节点，再次 `advance` 提交新结果；
  回答本身留在你的会话里，不需要传给 engine。`continue` 重放的 waiting 按同一条处理，执行前
  先读 `output_directory` 里的已有产物，避免把草稿当没用过
- `action: "report_success"`：总结结果并列出输出文件
- `action: "report_failure"`：报告失败节点和错误原因。不要静默重试或切换工作流
- 仅有 `error` 字段：命令用法或前置条件不对（漏传 `--status`、`waiting` 没带问题、run id
  不存在等），run 状态没有变化。修好后再执行一次，不要当节点失败处理
- `error` 里出现 `Stale report` 或 `Missing --node/--revision`：说明提交时用的节点/轮次不是最新的
  （通常是另一个会话推进过这个 run）。先 `continue <run-id>` 拿最新的节点、问题和 `revision`，
  再决定怎么提交，不要重试旧参数

## 断点恢复

会话丢失（新会话、重启、换机器）时，让用户给出 run id，然后走「继续」。历史状态和产物都在
`.workflow/runs/<run-id>/` 下，`run.json` 的 `current` 记录当前节点、汇报状态、summary 和
待回答的问题。若上次停在 waiting，`continue` 会把这组问题原样重放出来，直接展示给用户即可，
不需要自己从 `run.json` 里翻；同时记下返回的 `revision`，后面的 `advance` 必须带上它。

用户只说「继续上次」但没给 run id 时，去 `.workflow/runs/` 找 `run.json` 中 `status` 为
`running` 或 `waiting` 的 run；多于一个就把候选列给用户选，不要自己猜。`completed` 和
`failed` 已是终态，不用再列。

## 边界

- 不要跳过节点、合并节点，也不要替 engine 决定顺序：`advance` 只接受 `current.node`，agent
  没有跳步的能力
- 用户回答只存在于你的会话里，engine 不保存回答
- `failed` 和 `completed` 一样是终态：`continue` 直接返回 `report_failure`，不会自动继续失败
  节点；要重做只能新起 run
