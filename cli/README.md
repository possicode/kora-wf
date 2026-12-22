# @possicode/kora-wf

开源项目，源码见 [github.com/possicode/kora-wf](https://github.com/possicode/kora-wf)。

kora-wf 命令行工具，提供四个子命令：

- `install`：安装随包技能，并把经过校验的 bundle 安装到项目或用户根目录。
- `lint`：只读校验一个工作流定义，不创建 run、不写入文件。
- `pack`：把 bundle 目录打包成 zip，便于分享或离线分发。
- `board`：在某个工作目录启动工作流面板，查看该目录下的工作流运行情况。

要求 Node.js >= 22.12。

## 安装与调用方式

推荐全局安装，之后在任意目录都能直接使用 `kora-wf`：

```bash
npm install --global @possicode/kora-wf
cd /path/to/project
kora-wf install
```

不全局安装时，用 npx 临时执行同一个 CLI。下文示例都写 `kora-wf`；没有全局安装时，把开头的
`kora-wf` 换成 `npx --package @possicode/kora-wf kora-wf`，子命令和参数不变：

```bash
npx --package @possicode/kora-wf kora-wf install
npx --package @possicode/kora-wf kora-wf lint ./workflow.yaml
npx --package @possicode/kora-wf kora-wf pack ./bundle
npx --package @possicode/kora-wf kora-wf install --from ./bundle.zip --scope project
npx --package @possicode/kora-wf kora-wf board
```

包名是带 scope 的 `@possicode/kora-wf`，不能写成 `npx kora-wf`。

## `kora-wf install`

把技能文件增量合并到目标目录的 `.agents/skills/`，供支持该约定的 agent 使用。
工作流定义随 kora-wf skill 安装在 `.agents/skills/kora-wf/assets/workflows/`，节点 skill 位于
kora-wf skill 的同级目录。

安装级别由 `--scope` 指定：

- `--scope project`：安装到执行命令时的当前目录 `.agents/skills/`，只对该项目生效。
- `--scope user`：安装到用户根目录 `~/.agents/skills/`，所有项目共享。
- 不传 `--scope` 时：交互终端会询问；非交互环境或使用 `--json` 时默认 `project`。

其他行为：

- 源包中的同名文件会覆盖目标旧文件。
- 目标中额外的文件、skill 和 workflow 会保留，不会清空或镜像目标目录。
- 缺失目录会自动创建。
- 安装前会预检全部目标路径；存在类型冲突时零写入，命令退出码为 2。
- `--dry-run` 只输出计划，不修改文件。
- `--json` 输出机器可读结果，失败时同样输出 JSON。

重复执行 `install` 即可更新已安装的技能。

## 从 bundle 安装

`orchestrate` 或手工创建的 bundle 先打包成 zip，再安装；来源只接受本地 `.zip` 文件或 http(s) 链接的 zip，
目录一律拒绝：

```bash
kora-wf pack ./bundle --output ./bundle.zip
kora-wf install --from ./bundle.zip --scope project --dry-run --json
kora-wf install --from ./bundle.zip --scope project
kora-wf install --from https://example.com/bundle.zip --scope project
```

bundle 结构：

```text
bundle/
  workflow.yaml
  skills/                  可选；workflow 自有适配技能，没有技能变更时省略（存在时不能为空）
    <skill-name>/SKILL.md
  external/                可选；节点 skill_dependencies 声明的外部技能快照，保留原名（存在时不能为空）
    <external-skill>/SKILL.md
```

zip 内目录结构相同：`workflow.yaml` 位于压缩包根目录，或位于唯一的顶层目录内。直接把目录传给
`--from` 会报错，并提示先用 `kora-wf pack` 打包。

行为：

- workflow 会用 engine 的编排规则完整校验；保留 id `orchestrate` 不能由 bundle 覆盖，也不能使用保留技能名
  （驱动技能、`orchestrate` 的编排节点技能与节点技能模板）。
- 除驱动技能 `kora-wf` 外，节点技能名必须是 `kw-<workflow全称>-<节点简写>`，整体匹配 `^kw-[a-z][a-z0-9-]*$`；
  `external/` 中的外部技能保留原名，匹配 `^[a-z][a-z0-9_-]*$` 且不能是保留技能名或与 `skills/` 重名。
- workflow 引用的每个节点技能必须位于 bundle 或目标 `.agents/skills/`，`skill_dependencies` 引用的外部技能必须位于
  bundle 的 `external/`，且 `external/` 不能有未被 `skill_dependencies` 引用的技能；目标也必须先安装 kora-wf。
- bundle 内的节点技能 `SKILL.md` 必须符合节点技能模板的契约（frontmatter 名称、输入与输出、节点结果判定，
  以及提及 `skill_dependencies` 中的外部技能）；外部技能不检查文档契约。
- bundle 中的外部技能与节点技能一样按完整目录替换安装：目标不存在或空目录时创建，已存在时整目录替换并删除旧文件；
  bundle 未包含的其它技能与 workflow 保留。
- zip 会解压到系统临时目录，安装（含失败和 `--dry-run`）结束后删除；`__MACOSX/`、`.DS_Store`、`._*`
  等打包元数据会被忽略。路径穿越、符号链接、加密、分卷与 ZIP64 格式会被拒绝。
- 网络来源支持 http/https，跟随重定向；下载超时 60 秒、大小上限 100 MB，非 2xx 响应直接失败。
- `--from` 先预检所有落位；任何 conflict 都返回 2 且不写文件，非 JSON 输出提示「安装未完成」并列出冲突项。
- workflow 文件在全部技能落位后最后原子替换。
- `--json` 额外返回 `source` 与 `replacedSkills`；bundle 安装还返回 `workflow_id`、`skills`、`externalSkills`。

`kw-orchestrate-generate` 技能目录还会随包安装 `assets/node-skill-template.md`，供该节点生成新节点技能。

## `kora-wf lint`

只读校验一个工作流定义，不创建 run、不写入任何文件：

```bash
kora-wf lint ./workflow.yaml
kora-wf lint ./workflow.yaml --skills ./draft-skills --target /path/to/project
kora-wf lint ./workflow.yaml --target /path/to/project --json
```

- `<workflow>`：工作流 YAML 路径。
- `--skills <dir>`：草稿技能目录。节点技能优先在这里查找，并检查其 `SKILL.md` 是否符合节点技能契约；
  不在草稿中的节点技能回退到 `--target` 的已安装目录判断存在性（不检查文档契约）。
- `--target <dir>`：技能安装根目录，节点技能与外部技能都按 `<dir>/.agents/skills/<skill>/SKILL.md` 判断；
  `skill_dependencies` 的外部技能先查 `--skills` 草稿目录，再回退这里；默认当前目录。这里只判断存在性，不检查文档契约。
- `--json` 输出 `status`、`workflow`、`workflow_id`、`skills`、`target`、`problems`。

`problems` 的每项含 `code`、`severity`、`message`，可以带 `node_id` 或 `path`。按 `code` 判断问题类型，
不要依赖 `message` 文本。存在 error 时退出码为 1。

## `kora-wf pack`

把 bundle 目录打包成 zip，便于分享或离线分发；不读取也不写入安装目录：

```bash
kora-wf pack ./my-workflow
kora-wf pack ./my-workflow --output /tmp/my-workflow.zip --json
```

- `<bundle>`：bundle 目录，包含 `workflow.yaml`、可选的 `skills/` 与 `external/`。
- `--output <zip>`：输出路径，必须以 `.zip` 结尾；省略时写当前目录的 `<workflow id>.zip`。
- `--force`：覆盖已存在的输出文件；不加时报错并以退出码 1 结束。
- `--json` 输出 `status`、`bundle`、`output`、`workflow_id`、`skills`、`external_skills`、`files`、`bytes`。

打包前按安装时的同一套规则校验 bundle：图与引用、`kw-` 命名、保留名称、节点技能存在性与技能文档契约，
以及 `skill_dependencies` 与 `external/` 快照的一一对应；节点技能只认 bundle 内的，外部技能只认 bundle 的 `external/`，
都不回退到已安装技能。zip 只包含 `workflow.yaml`、`skills/**`、`external/**`，同样的 bundle 产出同样的字节。

## `kora-wf board`

在当前工作目录启动工作流面板服务：

- 固定监听 `127.0.0.1:4173`，启动成功后自动打开默认浏览器，`Ctrl+C` 停止。
- 面板读取 `<当前目录>/.workflow/runs/`，展示 run 列表与详情，并通过 SSE 实时刷新；
  另有工作流预览页，左栏切换工作流，只读展示工作流目录中当前定义的流程图与节点定义。
- 面板只读磁盘，不写文件；run 状态和产物由工作流引擎写入执行命令时所在目录的
  `.workflow/runs/`。
- 工作流定义优先取 `<当前目录>/.agents/skills/kora-wf/assets/workflows/`，不存在时回退到用户级
  `~/.agents/skills/kora-wf/assets/workflows/`，两处不合并。
- 端口被占用时会提示并退出。

因此 `board` 要和 run 数据在同一个目录启动。例如：

```bash
cd /path/to/project
kora-wf install
kora-wf board
```
