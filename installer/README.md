# @possicode/kora-wf

把 Codex workflow skill 及其内置的工作流定义增量安装到当前项目或用户根目录。

## 使用

```bash
npx --package @possicode/kora-wf kora-wf install
npx --package @possicode/kora-wf kora-wf install --scope project
npx --package @possicode/kora-wf kora-wf install --scope user
```

全局安装：

```bash
npm install --global @possicode/kora-wf
kora-wf install
```

不传 `--scope` 时，交互终端会询问安装级别；非交互环境或使用 `--json` 时默认使用
`project`。

- `--scope project`：安装到执行命令时的当前目录，即项目级 `.agents/skills/`。
- `--scope user`：安装到用户根目录，即用户级 `~/.agents/skills/`。
- 工作流按以下顺序查找，同名取第一个：项目内 `.kora-wf/workflows/`、用户级
  `~/.kora-wf/workflows/`、kora-wf skill 内置的 `workflows/`。自定义工作流放在前两处，
  不会被重新安装覆盖。
- 节点 skill 从 kora-wf skill 的同级目录读取。
- run 状态和产物写入 `~/.kora-wf/runs/`，可用环境变量 `KORA_WF_HOME` 改变根目录。

## 安装行为

- 向安装根目录补充 `.agents/skills/`，工作流定义随 skill 一起装在
  `.agents/skills/kora-wf/workflows/`。
- 源包中的同名文件会覆盖目标旧文件。
- 目标中额外的文件、skill 和 workflow 会保留。
- 不会清空或镜像目标目录。
- 缺失目录会自动创建。
- `--dry-run` 只输出计划，不修改文件。
- `--json` 输出机器可读结果。
