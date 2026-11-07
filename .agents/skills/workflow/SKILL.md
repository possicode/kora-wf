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

在项目根目录调用内部 engine：

```bash
node .agents/skills/workflow/scripts/run.mjs <workflow-name> [key=value...]
```

该命令会输出一个 JSON 结果。不要让用户直接调用 engine，也不要增加第二种 CLI 语法。

## 处理执行结果

- `needs_input`：将节点摘要和所有问题展示给用户，然后停止并等待回答。不得代替用户
  回答，也不得提前声称节点已完成。
- 用户回答后，将原始回答写入
  `.workflow/replies/<run-id>-<node-id>.txt`，恢复同一个 run：

  ```bash
  node .agents/skills/workflow/scripts/run.mjs <workflow-name> \
    --run <run-id> --reply-file <reply-path>
  ```

  然后继续按相同规则处理下一个 JSON 结果。
- `succeeded`：总结结果并列出输出文件。
- `failed`：报告失败节点和错误原因。不要静默重试或切换工作流。

节点顺序、运行状态、日志、重试、产物校验和恢复由 engine 负责。节点 skill 每次只接收
一个节点的上下文。
