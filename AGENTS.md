# 工作流路由

当用户消息以 `/workflow` 开头时，加载并遵循
`.agents/skills/workflow/SKILL.md`。

对用户只展示一种工作流语法：

```text
/workflow <workflow-name> [key=value...]
```

Node.js engine 及其内部控制参数都保持为内部实现。不要让用户单独执行校验、恢复、
产物列表或其他 engine 命令。
