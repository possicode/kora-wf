---
name: workflow
description: 通过 `/workflow` 指令运行仓库工作流，支持工作流名称、键值参数、用户确认、节点 skill、产物校验和断点恢复。
---

# 工作流

用户输入 `/workflow`，或要求运行本仓库中的命名工作流时，使用此 skill。

## 入口

对用户只暴露这一种形式：

```text
/workflow <workflow-name> [key=value...]
```

## 你的职责

engine 只负责节点顺序、run 状态落盘和产物校验，**节点由你自己执行**：不要调用任何外部
agent 或子进程去跑节点，也不要另起一个会话。

## 三步循环

### 1. 开工

```bash
node .agents/skills/workflow/scripts/run.mjs start <workflow-name> [key=value...]
```

返回 `ready`，带上 `context_path`、`output_directory` 和 `run_id`。

### 2. 执行节点

1. 读取 `context_path` 指向的 context.yaml，以及其中 `inputs` 列出的全部文件
2. 使用 context 里 `node.skill` 对应的 skill，执行且仅执行这一个节点，产物只写入
   `output_directory`
3. 把 `{"status": ..., "summary": ..., "questions": [...]}` 写入 context 里的
   `result_file`，形状见 `schemas/node-result.schema.json`

engine 会校验声明的必需产物，缺任何一个都会判该节点失败；报 `succeeded` 前自己先确认产物
已落盘。

### 3. 交付

```bash
node .agents/skills/workflow/scripts/run.mjs advance <run-id>
```

engine 读取当前节点的 `result_file`，校验产物，然后返回下一个 `ready` 或终态。重复第 2、3
步直到结束。

## 处理返回

- `ready`：回到第 2 步，执行这个节点
- `needs_input`：把 `summary` 和全部 `questions` 展示给用户，然后停止并等待回答。不得代替
  用户回答，也不得提前声称节点已完成。拿到回答后继续执行同一节点，重新写 `result_file`
  并再次 `advance`；回答本身留在你的会话里，不需要传给 engine
- `succeeded`：总结结果并列出输出文件
- `failed`：报告失败节点和错误原因。不要静默重试或切换工作流
- `error`：命令用法或前置条件不对（缺 `result.json`、run id 不存在等），run 状态没有变化。
  修好后再执行一次，不要当节点失败处理

## 断点恢复

会话丢失（新会话、重启、换机器）时，用 run id 取回当前节点：

```bash
node .agents/skills/workflow/scripts/run.mjs resume <run-id>
```

返回与 `ready` 相同的结构，重新给出 context.yaml 路径。历史状态和产物都在
`.workflow/runs/<run-id>/` 下。

## 边界

- 不要跳过节点、合并节点，也不要替 engine 决定顺序：`advance` 只接受 `current_node`，agent
  没有跳步的能力
- 用户回答只存在于你的会话里，engine 不保存回答
- `failed` 是终态，`resume` 只会原样返回失败，不会重跑
