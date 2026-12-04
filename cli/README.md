# @possicode/kora-wf

kora-wf 命令行工具：`install` 把 kora-wf 工作流技能及其内置的工作流定义增量安装到当前项目或
用户根目录，适用于支持 `.agents/skills/` 约定的 agent；`board` 启动工作流面板服务。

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
- 工作流只从 kora-wf skill 的 `workflows/` 目录读取。
- 节点 skill 从 kora-wf skill 的同级目录读取。
- run 状态和产物写入执行命令时所在工作目录的 `.workflow/runs/`。

## 安装行为

- 向安装根目录补充 `.agents/skills/`，工作流定义随 skill 一起装在
  `.agents/skills/kora-wf/workflows/`。
- 源包中的同名文件会覆盖目标旧文件。
- 目标中额外的文件、skill 和 workflow 会保留。
- 不会清空或镜像目标目录。
- 缺失目录会自动创建。
- `--dry-run` 只输出计划，不修改文件。
- `--json` 输出机器可读结果。

## 开发

仓库是 pnpm workspace，依赖安装与 lockfile 都只在根目录：

```bash
pnpm install                 # 安装 engine / cli / board/* 的全部依赖
pnpm run typecheck           # 所有包 typecheck
pnpm test                    # 所有包测试 + 包图门禁
pnpm run build               # 构建前端与 cli，生成 dist / web / skills
pnpm run pack                # 构建并打包为 cli/possicode-kora-wf-<version>.tgz
node cli/dist/cli.js board   # 在当前目录启动工作流面板
```

前端单独开发（需同时运行 board 服务）：

```bash
pnpm --filter @possicode/kora-wf-board-web run dev
```

