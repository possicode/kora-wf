# 工作流路由

当用户消息以 `/kora-wf` 开头时，加载并遵循
`.agents/skills/kora-wf/SKILL.md`。

对用户只展示三种语法，按指令行匹配，不解读意图。新起必须指定工作流与运行标题，启动指令由工作流面板
生成后复制；`workflow:` 是工作流标识，`title:` 是必填的运行标题，可选的 `param:` 行覆盖工作流参数
默认值，每行一个，可重复：

```text
/kora-wf
workflow: <workflow-name>
title: <run-title>
param: <key>=<value>
```

继续已有 run：

```text
/kora-wf
run_id: <run-id>
```

从指定节点重试已有 run：

```text
/kora-wf
run_id: <run-id>
retry: <node-id>
```

`workflow:` 只能指定工作流，`title:` 只是 run 的展示名称、不是工作流参数；两者都不解读需求内容，
工作流参数只能由 `param:` 行显式给出，不从需求内容推断。做什么由工作流编排的节点决定。

Node.js engine 及其内部控制参数都保持为内部实现。不要让用户单独执行 `start`、
`advance`、`continue` 或其他 engine 命令，用户只提供 workflow 名、标题、参数、run id 或重试节点。

`.agents/skills/kora-wf/scripts/run.mjs` 是 `engine/` 的构建产物，不提交到仓库。在本仓库中
处理 `/kora-wf` 前，若该文件不存在，或 `engine/src/` 有改动尚未重新构建，先执行：

```bash
pnpm install --frozen-lockfile && pnpm --filter @possicode/kora-wf-engine run build
```

# 节点技能规范

创建或更新 workflow 节点技能时必须执行以下规则：

- 必须从 `.agents/skills/kw-orchestrate-generate/assets/node-skill-template.md` 创建：复制为
  `.agents/skills/<skill-name>/SKILL.md`，并替换 frontmatter 和正文。
- 技能名必须是 `kw-<workflow全称>-<节点简写>`：`<workflow全称>` 与所属 workflow YAML 的
  `id` 完全一致，不截断、不缩写；`<节点简写>` 是该节点职责的简短英文标识。示例：
  workflow `orchestrate` 的 `intake` 节点对应 `kw-orchestrate-intake`。
  技能目录名、frontmatter `name` 和 workflow YAML 的 `skill` 必须完全一致，且整体匹配
  `^kw-[a-z][a-z0-9-]*$`。`kora-wf` 驱动技能与模板 `kw-node-skill` 例外。workflow id 不是
  技能名，遵循单独的 workflow id 规则。
- 内置编排工作流 `orchestrate` 的 id 与 `kw-orchestrate-*` 技能名保留：用户工作流不能占用该
  id，也不能使用这些技能名。按 `kw-<workflow全称>-<节点简写>` 新建的节点技能归所属 workflow
  所有，不跨 workflow 复用。
- 外部技能不是节点技能：节点通过 `skill_dependencies` 声明依赖的传统技能（保留原名与原文），不要求 `kw-` 命名，
  不适用节点文档契约，不放入 `skills/`；节点仍由本 workflow 的 `kw-` 适配技能承担输入输出与结果
  判定，适配技能正文必须用反引号写出每个外部技能名。bundle 的外部技能快照放在 `external/`。
- `context.yaml`、`output_directory`、`run.json`、ticket 汇报协议和通用 `status` 协议
  只能由 `kora-wf` 声明，节点技能禁止重复。
- workflow YAML 是运行时输入输出绑定的唯一来源；节点技能中的输入输出名称必须与其完全一致。
- 产物路径和类型只在 workflow YAML 中声明，节点技能只按产物名描述，禁止写产物路径。
- 节点 `id` 是工作流内的实例名，`skill` 是执行者；二者不要求同名。
- 必须包含 `## 输入与输出`，且只使用 `### 输入` 和 `### 输出` 两个子章节。
- 必须包含 `## 节点结果判定`，只声明领域判定条件，禁止重复 JSON schema。
- 正文按模板中的「写法要求」精简：只写删掉就会改变行为的规则，不写解释段落与重复规则，正文不超过
  40 个非空行、约 2000 字。写法标准只维护在模板一处，其他文档引用、不复述。
