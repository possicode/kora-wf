# 工作流路由

当用户消息以 `/workflow` 开头时，加载并遵循
`.agents/skills/workflow/SKILL.md`。

对用户只展示两种语法。新起不带任何参数：

```text
/workflow
```

继续时 `run_id:` 是唯一的技能参数：

```text
/workflow
run_id: <run-id>
```

壳子不解读需求内容，也不决定工作流参数；做什么由工作流编排的节点决定。

Node.js engine 及其内部控制参数都保持为内部实现。不要让用户单独执行 `choose`、`start`、
`advance`、`continue` 或其他 engine 命令，用户只提供 run id。
