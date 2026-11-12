# @possicode/workflow

把 Codex workflow skill 及其内置的工作流定义增量安装到已有项目。

## 使用

```bash
npx --package @possicode/workflow possicode-wf install /path/to/project --dry-run
npx --package @possicode/workflow possicode-wf install /path/to/project
```

全局安装：

```bash
npm install --global @possicode/workflow
possicode-wf install /path/to/project
```

## 安装行为

- 向目标项目补充 `.agents/skills/`，工作流定义随 skill 一起装在
  `.agents/skills/workflow/workflows/`。
- 源包中的同名文件会覆盖目标旧文件。
- 目标中额外的文件、skill 和 workflow 会保留。
- 不会清空或镜像目标目录。
- 缺失目录会自动创建。
- `--dry-run` 只输出计划，不修改文件。
- `--json` 输出机器可读结果。
