# @possicode/kora-wf

开源项目，源码见 [github.com/possicode/kora-wf](https://github.com/possicode/kora-wf)。

kora-wf 命令行工具，提供两个子命令：

- `install`：把 kora-wf 工作流技能（含内置的工作流定义和节点 skill）增量安装到项目或用户根目录。
- `board`：在某个工作目录启动工作流面板，查看该目录下的工作流运行情况。

要求 Node.js >= 22。

## 全局安装

推荐全局安装，之后在任意目录都能直接使用 `kora-wf`：

```bash
npm install --global @possicode/kora-wf
cd /path/to/project
kora-wf install
```

也可以不全局安装，用 npx 临时执行（每次都要带 `--package`）：

```bash
npx --package @possicode/kora-wf kora-wf install
```

## `kora-wf install`

把技能文件增量合并到目标目录的 `.agents/skills/`，供支持该约定的 agent 使用。
工作流定义随 kora-wf skill 安装在 `.agents/skills/kora-wf/workflows/`，节点 skill 位于
kora-wf skill 的同级目录。

安装级别由 `--scope` 指定：

- `--scope project`：安装到执行命令时的当前目录 `.agents/skills/`，只对该项目生效。这是默认级别。
- `--scope user`：安装到用户根目录 `~/.agents/skills/`，所有项目共享。
- 不传 `--scope` 时，交互终端会询问；非交互环境或使用 `--json` 时默认 `project`。

其他行为：

- 源包中的同名文件会覆盖目标旧文件。
- 目标中额外的文件、skill 和 workflow 会保留，不会清空或镜像目标目录。
- 缺失目录会自动创建。
- 目标路径与源文件类型冲突（例如目标中已有同名目录）会记为 conflict，命令退出码为 2。
- `--dry-run` 只输出计划，不修改文件。
- `--json` 输出机器可读结果，失败时同样输出 JSON。

重复执行 `install` 即可更新已安装的技能。

## `kora-wf board`

在当前工作目录启动工作流面板服务：

- 固定监听 `127.0.0.1:4173`，启动成功后自动打开默认浏览器，`Ctrl+C` 停止。
- 面板读取 `<当前目录>/.workflow/runs/`，展示 run 列表与详情，并通过 SSE 实时刷新。
- 面板只读磁盘，不写文件；run 状态和产物由工作流引擎写入执行命令时所在目录的
  `.workflow/runs/`。
- 工作流定义优先取 `<当前目录>/.agents/skills/kora-wf/workflows/`，不存在时回退到用户级
  `~/.agents/skills/kora-wf/workflows/`，两处不合并。
- 端口被占用时会提示并退出。

因此 `board` 要和 run 数据在同一个目录启动。例如：

```bash
cd /path/to/project
kora-wf install
kora-wf board
```
