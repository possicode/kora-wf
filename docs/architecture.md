# Kora WF 仓库设计

> **唯一权威文档。** 2026-12-03 由 `engine-v3-design.md`、`board-design.md`、`board-refactor.md`、
> `board-packages.md` 合并并按当前代码校正，四份原文已删除（可在 git 历史中查看）；2026-12-22
> 并入 `external-skill-adaptation.md`，原文同样删除。
>
> 规则：任何实现变动只更新本文；不再新增同主题的第二份设计文档，也不把历史方案留在 `docs/` 里
> 与新代码并存。

## 1. 系统全景

Kora WF 是「**agent 执行节点 + engine 调度 + board 观察**」的工作流系统。

```text
用户在 agent 会话里发 /kora-wf 指令
        │
        ▼
kora-wf 技能 ──调用──> run.mjs（engine CLI）──读写──> <cwd>/.workflow/runs/<run_id>/
        │                                                   ▲
        │ 读取 context.yaml，执行节点技能                      │ 每次请求直接读
        ▼                                                   │
   output/ 产物 ────────────────────────────────────> board server :4173 ──SSE──> board web
                                                            ▲
                                             engine 写命令成功后 POST /api/notify
```

三条硬边界：

| 角色 | 做什么 | 不做什么 |
| --- | --- | --- |
| engine | 校验工作流、调度节点、校验产物、维护时间线 | 不执行节点、不理解业务、不认识 agent 宿主与 board |
| 节点技能 | 执行单个节点，把产物写进 `output_directory` | 不推进 run、不调度其他节点 |
| board | 读磁盘、画图、展示状态、复制指令 | 不写文件、不执行 engine 命令、不保存状态 |

所有状态都在 `<工作目录>/.workflow/runs/<run_id>/`，没有数据库、缓存或后台刷新。

## 2. 仓库结构与包边界

### 2.1 目录

```text
engine/                    @possicode/kora-wf-engine（私有，不发布）
  src/
    bin.ts                 宿主适配：组装 EngineEnv，调用 CLI
    index.ts               对外只读入口（board / CLI 共用）
    protocol/              命令输入输出、context、错误码、诊断（形状与 code）、JSON 类型
    definition/            工作流定义：YAML schema、模板、图、参数、规则形状与执行器（check.ts）、校验入口、来源与快照
    validation/            全部校验规则及其组合：想知道「校验了什么」只看这里
      scenarios.ts         校验场景：每个入口执行哪些规则（唯一组合处）
      rules/               能否运行的单条规则：图、引用、循环、技能存在、id 与文件名
      conventions/         宿主与技能约定的单条规则：kw- 命名、保留名称、SKILL.md 契约
    run/                   run.json schema、事件、apply、派生、不变量、布局、存储
    artifacts/             产物类型注册表与扫描
    orchestration/         调度、输入解析、派发、返回生成、守卫、命令
    cli/                   命令注册、argv 解析、notify
  tests/                   vitest

cli/                       @possicode/kora-wf（唯一发布物）
  src/
    cli.ts                 入口：注册 install / lint / pack / board
    commands/              各子命令的参数解析与输出：install.ts、lint.ts、pack.ts、board.ts
    bundle/                bundle 目录的读取与打包
      read.ts              读取 skills/ 与 external/，校验目录结构与技能名
      pack.ts              把 bundle 打成 zip
    install/               安装与 bundle 来源
      installer.ts         随包合并、bundle 预检与技能目录安装
      bundle-source.ts     bundle 来源解析：本地 zip、http(s) zip
      scope.ts             project / user 安装级别
    lint/                  definition.ts：只读校验工作流定义
    shared/                fs.ts（路径探测）、zip.ts（zip 读写）、skill-name.ts（技能名安全校验）、
                           skill-files.ts（技能目录文件枚举）
  scripts/
    prepare-skills.mjs     .agents/skills + template → cli/skills
    assemble-web.mjs       board/web/dist → cli/web
  esbuild.config.mjs       打包 dist/cli.js
  skills/                 构建产物（gitignore）
  web/                    前端组装产物（gitignore）
  dist/                   打包产物（gitignore）

board/                     board 功能，整体不发布
  contract/                零依赖协议内核
  server/                  Hono 服务端
  web/                     React 前端

.agents/skills/            仓库自用的一套已安装技能
  kora-wf/                 驱动技能 + scripts/run.mjs + assets/workflows/*.yaml
  kw-*/                    除 kora-wf 外的全部节点技能
scripts/check-package-graph.mjs  包图门禁
pnpm-workspace.yaml        engine / cli / board/* 与共享依赖 catalog
```

### 2.2 包

| 包 | 角色 | 是否发布 | 依赖 |
| --- | --- | --- | --- |
| `@possicode/kora-wf-engine` | 工作流引擎 | 否 | contract、commander、yaml、zod |
| `@possicode/kora-wf-board-contract` | 协议内核：DTO、响应码、线上常量 | 否 | 无 |
| `@possicode/kora-wf-board-server` | board 服务端 | 否 | contract、engine、hono、@hono/node-server、zod |
| `@possicode/kora-wf-board-web` | board 前端 | 否 | contract、React 19、react-router 7、@xyflow/react、dagre |
| `@possicode/kora-wf` | CLI、安装器、组装根 | **是** | hono、@hono/node-server、commander、yaml、zod（内部包全部 bundle） |

包级依赖方向：

```text
contract  ←  engine
contract  ←  server  ←  cli（devDependency，打包时内联）
contract  ←  web
engine    ←  server
engine    ←  cli（devDependency，打包时内联）
```

- `contract` 不 import 任何外部包，不出现 `node:*`、`document`、`window`。
- 内部包一律通过包名引用，禁止深路径；任何包不得 import 发布物 `cli`。
- `web` 产物只写 `board/web/dist`，由 `cli` 打包时复制到 `cli/web`；只有发布物写发布目录。

门禁由 `scripts/check-package-graph.mjs` 执行，根 `pnpm test` 最后一步运行。

### 2.3 模块解析

- 内部包 `exports` 直接指向 TypeScript 源码，不单独产出 `d.ts`：
  `{ "types": "./src/index.ts", "default": "./src/index.ts" }`。
- 各消费包在 `tsconfig.json` 的 `paths` 里映射到源码；`allowImportingTsExtensions: true`。
- 所有源码相对 import 带扩展名（`.ts` / `.tsx`）。
- 构建时由 esbuild 或 rsbuild 直接编译，未声明的依赖在 pnpm 严格 `node_modules` 下会直接失败。

## 3. 入口与指令协议

### 3.1 CLI

发布物 `kora-wf` 只有四个命令：

```bash
kora-wf install [--from <zip>] [--scope project|user] [--dry-run] [--json]
kora-wf lint    <workflow.yaml> [--skills <dir>] [--target <dir>] [--json]
kora-wf pack    <bundle> [--output <zip>] [--force] [--json]
kora-wf board
```

- CLI 有两种等价调用方式：全局安装后的 `kora-wf <子命令>`，以及不安装时的
  `npx --package @possicode/kora-wf kora-wf <子命令>`，子命令与参数完全相同。节点技能和文档声明
  CLI 命令时，必须同时给出 npx 形式或明确的替换规则，不能默认用户已全局安装。
- `install`：无 `--from` 时把 `cli/skills` 合并到目标根目录；有 `--from` 时完整校验 zip 形式的 bundle，
  替换其中的适配技能与外部技能快照目录并安装 workflow，已存在的技能目录统一整目录替换。`--from` 只接受
  本地 `.zip` 或 http(s) zip 链接，目录需先用 `kora-wf pack` 打包；zip 解压到临时目录并在安装结束后清理。
- `lint`：只读校验工作流定义，不创建 run、不写文件。`--skills` 草稿技能目录同时检查存在性与文档契约；
  `--target` 是技能安装根目录，用于判断已安装技能与外部技能是否存在（都查 `.agents/skills`），默认当前目录。
  规则组合为引擎的 `bundleChecks`，与安装时同一套。
- `pack`：把 bundle 目录打包成 zip，先按同一套 `bundleChecks` 校验 bundle 自洽（含 `skill_dependencies` 与
  `external/` 对应关系）；输出必须以 `.zip`
  结尾，省略 `--output` 时写当前目录的 `<workflow id>.zip`，已存在时要求 `--force`。
- `board`：在当前工作目录启动只读面板，固定监听 `127.0.0.1:4173`，前端资源取自 `<packageRoot>/web`。

engine 命令不对用户暴露，由 kora-wf 技能内部调用：

```bash
node "<skill-dir>/scripts/run.mjs" start    <workflow> --title <title> [--param key=value]...
node "<skill-dir>/scripts/run.mjs" continue <run-id>
node "<skill-dir>/scripts/run.mjs" advance  <run-id> --ticket <t> --status completed|waiting|failed \
                                            [--branch <key>] [--question <text>] [--error <text>]
node "<skill-dir>/scripts/run.mjs" answer   <run-id> --ticket <t> --text <answer>
node "<skill-dir>/scripts/run.mjs" retry    <run-id> --node <node-id>
```

`run.mjs` 是 `engine/src/bin.ts` 的 esbuild 产物，位于
`.agents/skills/kora-wf/scripts/run.mjs`，不提交仓库。处理 `/kora-wf` 前若它不存在或 `engine/src/`
有改动尚未重新构建，先执行：

```bash
pnpm install --frozen-lockfile && pnpm --filter @possicode/kora-wf-engine run build
```

### 3.2 用户指令语法（AGENTS.md）

用户只使用三种语法，按指令行匹配，不解读意图。新起必须指定工作流，启动指令由 board 生成后复制：

```text
/kora-wf
workflow: <workflow-name>
title: <run-title>
param: <key>=<value>
```

```text
/kora-wf
run_id: <run-id>
```

```text
/kora-wf
run_id: <run-id>
retry: <node-id>
```

- `workflow:` 只指定工作流；`title:` 是必填的运行标题，只用于展示与识别 run，不参与工作流参数。
- 参数只能由可重复、可省略的 `param:` 行显式给出，不从需求内容推断。
- `param:` 值取第一个 `=` 之后的整行，原样传给 `--param`；由 engine 做类型解析与校验。
- `title:` 取冒号之后的整行，原样传给 `--title`；缺失 `title:` 的启动指令不执行。
- engine 内部控制参数与命令保持内部实现，不让用户单独执行。

### 3.3 驱动技能（kora-wf/SKILL.md）

- 收到 `execute_node` 必须本轮执行并提交结果；只有 `request_input`、`run_succeeded`、
  `run_failed` 或命令错误才能结束本轮。
- 启动命令必须带 `--title`；`title:` 作为单行展示文本原样传入，缺失 `title:` 时不调用引擎，
  提示用户从面板复制完整指令。
- `advance` / `answer` 不自己拼，只使用最近一次返回的 `next`，替换 `"<问题>"`、`"<原因>"`、
  `"<用户原话>"` 占位符并保证引号转义。
- 只有 `/kora-wf` 而没有指令行时不调用引擎，提示用户在面板新建 run 并复制启动指令；不替用户选择工作流。
- `request_input` 后展示问题并结束本轮，用户回答后调用 `answer`，再按返回继续。
- `lint` 由节点技能自己执行：先探测 `kora-wf`，不可用时改用
  `npx --package @possicode/kora-wf kora-wf lint`，两种写法参数一致；不向驱动技能提交内部请求，
  也不重新执行 `/kora-wf`。
- 驱动技能只负责定位与调度，不承载节点技能编写规范：节点技能模板随 `kw-orchestrate-generate`
  技能分发，复制模板、命名与章节契约都由该节点自行执行。
- 命令错误原样展示 `error.code` / `error.message`，不自动重试、不调 `continue`。
- 节点由当前 agent 执行，禁止派生子 agent、跳过或合并节点。

### 3.4 节点技能契约

节点技能从 `kw-orchestrate-generate` 技能自带的 `assets/node-skill-template.md` 创建：生成节点复制该文件
后替换 frontmatter 与正文。目录名、frontmatter `name` 与 workflow YAML 的 `skill` 必须一致；
节点 `id` 是工作流内实例名，可与 `skill` 不同。除 `kora-wf` 驱动技能外，技能名必须是
`kw-<workflow全称>-<节点简写>`：`<workflow全称>` 与所属 workflow YAML 的 `id` 完全一致，不截断、
不缩写；`<节点简写>` 是该节点职责的简短英文标识。技能名整体匹配 `^kw-[a-z][a-z0-9-]*$`，且以
`kw-<workflow全称>-` 开头，归所属 workflow 所有，不跨 workflow 复用。
仓库中的规范路径是 `.agents/skills/kw-orchestrate-generate/assets/node-skill-template.md`，构建时随整个
技能目录一起复制。按 skill 目录约定放在 `assets/`（产出时直接使用的文件），且不命名为 `SKILL.md`，
避免宿主递归扫描时把模板误识别为独立技能。

- 技能只按**产物名**描述产物，不写路径和类型；路径与类型只在 workflow YAML 声明，经
  `context.yaml` 下发。
- `## 输入与输出` 只包含 `### 输入` 和 `### 输出`，名称与 YAML 的 `inputs` / `outputs` 键完全一致。
- 可选输入（`${...?}`）可能为 `null`，必须说明何时为 `null` 以及如何处理。
- 可选产物必须说明何时不产出。
- `## 节点结果判定` 只声明领域条件（`waiting` / `completed` / `failed`），不重复 JSON schema。
- `context.yaml`、`output_directory`、ticket、通用 `status` 协议只能由 kora-wf 技能声明。
- 节点 `skill_dependencies` 声明的是**外部技能能力**，不是节点技能：保留原名原样使用，不要求 `kw-` 命名与文档契约，
  不复制进 `skills/`；适配技能正文必须用反引号写出每个外部技能名，并在 `context.yaml` 的
  `skill_dependencies` 中按解析出的绝对路径调用它。详见 3.5。

### 3.5 外部技能适配

节点可以调用按通用 agent skill 约定编写、已装在宿主或项目技能目录里的共享技能（如 `antv-g2-chart`、
`e2e-selftest-contract`）。它们不遵循节点技能契约：技能名不匹配 `^kw-<workflow id>-`，没有
`## 输入与输出`、`## 节点结果判定` 等章节，也不认识 `context.yaml` 与 `completed` / `waiting` /
`failed` 协议，且通常可独立升级、不应被复制成 workflow 私有技能。

职责分离：节点仍是本 workflow 的 `kw-<workflow全称>-<节点简写>` 适配技能，持有 `inputs` / `outputs`、
分支、结果判定与交互；外部技能只是节点依赖的能力，由节点的 `skill_dependencies` 声明，保留原名与原文，
不参与节点技能命名与文档契约检查。

约束：

- `skill_dependencies` 每项匹配 `^[a-z][a-z0-9_-]*$`，同一节点内不重复，且不能等于节点 `skill`；
- 不能使用保留技能名（驱动技能、`orchestrate` 节点技能与节点模板）；
- 适配技能正文必须用反引号写出每个外部技能名，把声明的依赖真正绑定到执行流程；
- engine 只校验外部技能是否存在，不读取、不校验外部技能的文档。

| 规则 | 节点 `skill` | 外部技能 `skill_dependencies` |
| --- | --- | --- |
| 命名约定 `skillNamePattern` | 要求 `kw-<workflow id>-*` | 不检查 |
| 保留名 `reservedNames` | 检查 | 检查 |
| 存在性 `skillsExist` | 通过 `skillExists` | 不检查 |
| 外部存在性 `externalSkillsExist` | 不检查 | 通过 `resolveExternalSkill` |
| 文档契约 `skillDocs` | 按模板契约检查 | 不检查；只要求适配技能正文提到外部技能名 |

宿主解析：`engine/src/bin.ts` 提供 `resolveExternalSkill(name)`，按顺序搜索 kora-wf 技能的同级技能目录、
当前工作目录 `.agents/skills`、用户目录 `~/.agents/skills`，`<目录>/<name>/SKILL.md` 存在即命中；engine
不认识这些路径，只接收解析函数。

派发时把解析出的绝对目录写入 `context.yaml` 的 `skill_dependencies`（见 4.4），适配技能从该路径读取
`SKILL.md`，并以该目录为根使用其中的脚本与引用文件；任一依赖不可解析时产生失败 step 并 `run_failed`。
`start` 在宿主提供解析器时检查存在性，`lint` 从 `--target` 根的 `.agents/skills` 解析，`pack` 与 bundle
安装只认 bundle 的 `external/`，不回退目标环境。诊断码 `missing_external_skill` 与
`skill_doc_missing_external` 见 4.2。

orchestrate 的设计、生成、校验与安装都围绕适配层与声明进行，不生成或改写外部技能；具体规则见 4.2。

不做：节点不能直接把外部技能名当作 `skill` 跳过适配器；不把外部技能改名、改写或复制到 `skills/`；
`pack` 不接受从宿主目录拉取外部技能的参数，也不隐式读取安装目录。

## 4. Engine v3

### 4.1 核心概念

| 概念 | 定义 |
| --- | --- |
| Workflow | 一份 YAML 定义的有向图：节点、出边、输入模板、产物声明 |
| Run | 一次执行实例：工作流快照、标题、参数、只追加时间线 |
| Step | 节点的一次执行；循环与重试会产生多个 step，每个 step 独立目录 |
| 时间线 | `run.json` 的 `steps` 数组，只追加 |
| 有效时间线 | 去掉 `superseded_by` 已作废的 step 后剩下的部分 |
| head | 有效时间线最后一个 step；run 当前状态完全由它决定 |
| ticket | `"<head.seq>.<已回答的 interaction 数>"`，用于拒绝过期上报 |

### 4.2 Workflow YAML

根字段：

| 字段 | 必填 | 约束 |
| --- | --- | --- |
| `id` | 是 | `^[a-z][a-z0-9-]*$`，与文件名一致 |
| `description` | 否 | 用于 board 新建时展示 |
| `params` | 否 | `default` / `required` / `description`；`default` 与 `required: true` 互斥 |
| `nodes` | 是 | 至少一个；**第一个节点是入口** |

节点字段：

| 字段 | 必填 | 约束 |
| --- | --- | --- |
| `id` | 是 | `^[a-z][a-z0-9_-]*$`，工作流内唯一 |
| `name` | 否 | 展示名 |
| `skill` | 是 | 执行者名称，对 engine 不透明 |
| `skill_dependencies` | 否 | 外部技能名数组，默认 `[]`；每项匹配 `^[a-z][a-z0-9_-]*$`，不重复且不能等于 `skill`；保留原名，不参与 `kw-` 命名与节点文档契约 |
| `next` | 否 | 单一后继节点 id |
| `branch` | 否 | 分支键 → 节点 id 或 `$end`，至少两项；与 `next` 互斥 |
| `max_visits` | 否 | 正整数；只限制自动调度，`retry` 不受限 |
| `inputs` | 否 | 任意 JSON，字符串可含模板引用 |
| `outputs` | 否 | 产物名 → `{ path, type = file, required = true }`；路径必须是节点输出目录内的相对路径，同节点产物路径不能重叠 |

控制流：

- 入口固定为 `nodes[0]`；`next` 与 `branch` 都不写即终点。
- 分支目标为 `$end` 或无出边时 run 成功结束；`$end` 只允许出现在 `branch` 中。
- 任何回边都合法；是否继续循环由节点选择的业务分支决定。
- 自动调度到某节点时，若有效时间线上该节点的 step 数（含失败）已达 `max_visits`，
  产生一个 failed step 并 `run_failed`；每次 `retry` 只多放行一次。
- 多前驱汇合无需声明，单游标下到达即执行。

输入引用：

| 写法 | 含义 | 加载期要求 |
| --- | --- | --- |
| `${params.<name>[.<path>...]}` | 必需参数 | 参数已声明且 `required: true` 或有 `default` |
| `${params.<name>[.<path>...]?}` | 可选参数 | 参数已声明；必须是整串引用 |
| `${nodes.<id>.outputs.<name>}` | 必需产物 | 节点/产物已声明、产物 `required`、不是自身、被引用节点支配消费节点 |
| `${nodes.<id>.outputs.<name>?}` | 可选产物 | 节点/产物已声明，可以是自身；必须是整串引用 |

- 可选引用只能整串出现，因为它可能为 `null`。
- 引用 `required: false` 的产物必须用 `?`。
- 支配在有环图上同样成立：从入口到消费节点的每条路径都经过被引用节点，所以必需引用永远可解析。
- 派发时从有效时间线上被引用节点最近一次 completed step 取产物路径。

工作流校验：

校验先做结构解析，再执行场景给出的规则组合。结构解析固定执行：YAML 结构（`strictObject`，
未知字段报错）、标识符、产物路径、同节点路径不重叠。结构有问题时只返回结构诊断。

规则都实现为 `WorkflowCheck`（`{ stage, run(workflow) => Diagnostic[] }`，与执行器一起定义在 `definition/check.ts`），诊断统一由
`DiagnosticResult.error` / `DiagnosticResult.warning` 构造（包括结构诊断与 lint 的 `workflow_unreadable`），
`Diagnostic` 形状与全部 code（`DiagnosticCode`）定义在 `protocol/diagnostics.ts`，lint 的 `problems` 原样输出；由 `runChecks` 按阶段
执行；一个阶段内的诊断全部收集，该阶段出现 error 就不再执行后续阶段，避免图有缺口时报出连带的噪音。
规则需要的外部能力（技能是否存在、技能文档内容、期望的文件名）由工厂函数在构造时注入，规则本身是纯函数。

| 阶段 | 规则 | 诊断码 | 位置 |
| --- | --- | --- | --- |
| SHAPE | 节点 id 唯一；出边目标存在或为 `$end`；多个分支键指向同一目标（warning） | `duplicate_node_id`、`unknown_target`、`duplicate_branch_target` | `validation/rules/graph.ts` |
| CONNECTIVITY | 所有节点从入口可达；所有节点都能到达终点 | `unreachable_node`、`unreachable_end` | `validation/rules/graph.ts` |
| SEMANTICS | 模板引用满足上表 | `unknown_param`、`not_dominating` 等 | `validation/rules/references.ts` |
| SEMANTICS | 环上没有任何 `max_visits`（warning） | `unbounded_loop` | `validation/rules/loops.ts` |
| SEMANTICS | 宿主注入 `skillExists` 时，每个 `skill` 都存在 | `missing_skill` | `validation/rules/skills.ts` |
| SEMANTICS | 宿主注入 `resolveExternalSkill` 时，每个 `skill_dependencies` 都存在 | `missing_external_skill` | `validation/rules/skills.ts` |
| SEMANTICS | 工作流 id 与文件名一致 | `workflow_id_mismatch` | `validation/rules/workflow-id.ts` |
| SEMANTICS | 技能名匹配 `^kw-[a-z][a-z0-9-]*$` 且以 `kw-<workflow id>-` 开头（只检查节点 `skill`） | `invalid_skill_name` | `validation/conventions/naming.ts` |
| SEMANTICS | 不占用保留工作流 id，不使用保留技能名（`skill` 与 `skill_dependencies` 都检查） | `reserved_workflow_id`、`reserved_skill_name` | `validation/conventions/naming.ts` |
| SEMANTICS | 适配技能文档满足 3.4 节点技能契约，并提及每个外部技能名 | `skill_doc_*` | `validation/conventions/skill-doc.ts` |

按场景组合：每个入口只调用 `engine/src/validation/scenarios.ts` 中的一个函数，函数体平铺列出规则，
不嵌套其他组合；`loadWorkflow`、`readWorkflowSnapshot` 只负责读取与错误码，不自行追加规则。

| 场景 | 调用方 | 组合 | 说明 |
| --- | --- | --- | --- |
| `start` | `orchestration/commands/start.ts` | `startChecks({ name, skillExists, resolveExternalSkill })`：图、引用、循环、技能与外部技能存在、id 与文件名一致 | 能运行的最低要求；不检查命名约定，手写的非 `kw-` 工作流仍可运行 |
| 读 run 快照（`continue` / `advance` / `answer` / `retry`） | `orchestration/run.ts` | `snapshotChecks`：无规则，只做结构解析 | 快照是 `start` 校验后写出的；规则随引擎升级变化或技能被卸载，都不该让进行中的 run 变成 `run_corrupted`。时间线与快照的一致性仍由 `loadRun` 检查 |
| `lint` | `cli/src/lint/definition.ts` | `bundleChecks({ skillExists, resolveExternalSkill, readSkill })`：`start` 的运行规则（不含 id 与文件名）加命名约定与技能文档 | 草稿文件名不一定对应 id；只对 `--skills` 草稿目录中的节点技能检查文档契约；外部技能从草稿目录与目标技能目录解析 |
| bundle 安装 | `cli/src/install/installer.ts` | `bundleChecks({ skillExists, resolveExternalSkill, readSkill })`：规则与 `lint` 相同 | bundle 文件名固定为 `workflow.yaml`，不检查 id 与文件名；节点技能存在于 bundle 或目标范围；外部技能只认 bundle 的 `external/`；只对 bundle 内适配技能检查文档契约 |
| 仓库契约测试 | `engine/tests/skill-contract.test.ts` | `startChecks` + `skillNamePattern` + `skillDocs` | 测试专用，不属于运行时场景；内置工作流使用保留名称，因此不含 `reservedNames` |

`start` 失败统一为 `workflow_invalid`。CLI 的 `lint` 返回全部诊断（含 warning）。`engine/src/index.ts` 只导出
`inspectWorkflowText`、`formatDiagnostic`、诊断类型与外部场景 `bundleChecks`；单条规则、`runChecks`
与其余场景都留在 engine 内部。

工作流来源与快照：

- 只从 `<kora-wf 技能目录>/assets/workflows/<id>.yaml` 读取；目录由 `bin.ts` 通过
  `EngineEnv.workflowDir` 注入，engine 内部不拼宿主路径。按 skill 目录约定放在 `assets/`：工作流 YAML
  由引擎、board 与安装器读写，不加载进 agent 上下文。
- board 通过 `listWorkflows` 列出全部工作流，单个文件解析失败或 `id` 与文件名不符时跳过。
- `start` 把解析后的工作流写入 run 目录的 `workflow.json`；之后所有命令只读快照，读快照时只做结构解析。
  修改 YAML 只影响新 run。

当前内置工作流 `orchestrate`：
`intake → review → design → generate → validate → install → debug`。intake 首轮按启动描述信息量
自适应：描述不足时只做快速提问，不读仓库或写完整草案；描述充分时直接起草并提问；随后经逐阶段深挖、
定稿确认完成目标固化，并直接采用当前 kora-wf 驱动技能所在的安装范围。review 只读审查 `goal`：没有
阻塞问题时经 `passed` 进入 design，有阻塞问题时经 `gaps` 回到 intake。design 先做设计自审，再一次性
取得用户确认，产出机器契约；被 debug 退回时以上一轮设计为底稿处理调试问题。generate 生成定义与新建/
修改技能；返工时按最新设计修改并修复仍成立的校验问题。validate 在 lint 与契约比对之外，还把执行规格
逐条追溯到技能正文；返工时对受影响节点做增量追溯与内容检查，通过 `passed` 进入 install，或通过 `fix`
回到 generate。install 确认校验通过后组装 bundle、打包并安装到当前范围，产出供安装与最终分享的
`bundle` 与试运行启动指令；只新增或只替换本 workflow 自有内容时直接安装，替换其他内容或有冲突时先确认。
debug 带用户试运行刚安装的工作流，写出带问题分类的 `debug_report`：用户确认通过经 `passed` 结束 run，
报告附发布摘要；设计或实现问题经 `issues` 回到 design；需求级问题经 `requirements` 回到 intake 重新
澄清与审查。`intake`、`design`、`debug` 声明 `max_visits: 10`，`generate` 声明 `max_visits: 12`，
表示调试修改可在同一 run 内循环多次；没有技能变更时，`skills` 为可选产物且不产出。
七个节点的技能名依次为 `kw-orchestrate-intake`、`kw-orchestrate-review`、`kw-orchestrate-design`、
`kw-orchestrate-generate`、`kw-orchestrate-validate`、`kw-orchestrate-install`、`kw-orchestrate-debug`。
节点技能（含 orchestrate 生成的技能）的精简标准只写在节点技能模板的「写法要求」中：只写删掉就会改变
行为的短句规则，正文不超过 40 个非空行、约 2000 字。design 按此写短规格，generate 按此写技能并自查，
validate 把「精简」作为第六项检查，不达标经 `fix` 返工。

orchestrate 的关键约束：

- 安装范围直接取当前 kora-wf 驱动技能所在级别，不暴露 `target_scope` 参数，也不在项目级与
  用户级之间回退。
- design 中唯一一个 info string 为 `yaml workflow-design` 的代码块是机器契约；validate 用它比较
  节点、参数、分支和 `create` / `update` / `keep` 技能动作。人读部分的节点执行规格是 generate
  落地技能、validate 追溯核对的依据，不进入机器契约。
- 返工节点通过可选自引用读取自己上一轮的产物：intake 读 `previous_goal`，design 读
  `previous_design` 与 `current_workflow` / `current_skills`，generate 读
  `previous_workflow` / `previous_skills`，validate 读 `previous_validation`，debug 读
  `previous_debug_report`；首轮为 `null`。
- intake 的可选 `goal_review` 与 `debug_report`、generate 的可选 `validation` 与 `debug_report`、
  design 的可选 `debug_report` 首轮为 `null`，返工时读取上一轮报告。design 读取必需的
  `goal_review`，处理其中的建议级问题；debug 的 `requirements` 分支把 `debug_report` 交回 intake。
- install 只使用当前 kora-wf 驱动技能的安装范围：先确认 `validation` 通过，再组装 bundle 目录并
  `kora-wf pack` 成 `bundle`，dry-run 后安装；会替换其他内容或冲突时等待用户处理，成功后输出试运行启动指令
  并提示宿主是否需要新开会话。debug 每轮重新向用户发起调试，记录带问题分类的 `debug_report` 后选择
  `passed`、`issues` 或 `requirements`；`passed` 直接结束 run，不再有独立的发布节点。
- 外部技能只经节点 `skill_dependencies` 进入（见 3.5）：design 的节点表与机器契约包含该字段，自审确认外部
  技能已在目标范围存在且能力满足需求，执行规格只写适配层如何调用外部技能与转换输入输出；generate 写入
  `skill_dependencies` 并用反引号在适配技能正文中引用外部技能，不生成、不修改外部技能目录；validate 核对
  声明与设计一致、适配技能提及全部外部技能，不要求草稿目录包含外部技能；install 按声明从安装范围
  （`.agents/skills`）复制完整外部技能目录到 `bundle/external/<name>/`，缺失即失败。
- 用户生成技能必须复制已安装模板，不能自行定义输入输出或结果判定的结构。
- `orchestrate` 只保留可选 `workflow_id`：未传时新建，传入时修改对应工作流；没有独立
  `mode` 参数。

### 4.3 run.json 与派生

`run.json` 只追加，结构版本为 4：

```json
{
  "schema": 4,
  "run_id": "20261201-093000Z-weekly-report-3fa9c1",
  "title": "生成周报工作流",
  "workflow_id": "weekly-report",
  "workspace_root": "/Users/me/project",
  "params": { "channel_id": "oc_example" },
  "created_at": "2026-12-01T09:30:00.000+08:00",
  "steps": [
    {
      "seq": 1,
      "node": "collect",
      "status": "completed",
      "started_at": "...",
      "finished_at": "...",
      "interactions": [{ "question": "...", "answer": "..." }],
      "outputs": { "commits": { "path": "/abs/.../commits.md", "type": "file" } }
    }
  ]
}
```

Step 字段：`seq`（从 1 连续）、`node`、`status`、`started_at`、`finished_at`、`interactions`、
`outputs`（每次上报时记录磁盘上已存在的合格产物；只有 completed 的产物可被下游引用）、
`branch`（分支节点 completed 时）、`error`（failed 时）、
`superseded_by`（被重试作废时记录发起回退的 step seq）。

`title` 是 run 的展示标题，`start` 时必填：去掉首尾空白后不能为空，也不能含换行。它是 run 的元数据，
不是工作流参数，不参与 `inputs` 解析。

全部派生量都是纯函数，不落盘：

| 派生量 | 规则 |
| --- | --- |
| 有效时间线 | `steps.filter(s => s.superseded_by === undefined)` |
| head | 有效时间线最后一个 step |
| run 状态 | head 为 running / waiting → `active`；completed → `succeeded`；failed → `failed` |
| ticket | `"<head.seq>.<head.interactions 中已回答数>"` |
| 节点最近一次执行 | 有效时间线上该节点最后一个 step |
| 节点最近一次完成 | 有效时间线上该节点最后一个 completed step |
| 节点执行次数 | 有效时间线上该节点的 step 数（含失败） |
| run 汇总产物 | 每个节点最近一次完成的产物，键 `<节点id>.<产物名>` |

不变量在加载时检查，违反即 `run_corrupted`：

1. `steps` 非空，`seq` 从 1 连续。
2. `superseded_by` 指向一个更大且存在的 seq。
3. 有效时间线中除 head 外都是 `completed`。
4. head 为 `completed` 时，它的后继必须是终点。

不变量 4 依赖「每个命令最多提交一次 run.json」：节点完成与下一个 step 的创建在同一次写入里，
不存在「已完成但未交接」的中间态。

磁盘布局：

```text
<工作目录>/.workflow/
  runs/<run_id>/
    run.json
    workflow.json          工作流快照
    run.lock               写命令期间存在
    steps/
      001-requirements/
        context.yaml
        output/
```

每个 step 新目录、永不复用、永不删除。`.workflow/` 不提交仓库。

### 4.4 协议

所有命令输出单个 JSON 对象，`action` 决定 agent 下一步：

| action | 含义 | 额外字段 |
| --- | --- | --- |
| `execute_node` | 执行节点 | `run_id`、`node_id`、`skill`、`ticket`、`context_path`、`output_directory`、`next` |
| `request_input` | 等待用户回答 | 同上 + `question`；`next.answer` |
| `run_succeeded` | run 成功结束 | `run_id`、`outputs` |
| `run_failed` | run 失败结束 | `run_id`、`node_id`、`error`、`outputs` |

CLI 的 `lint` 不走这套协议：不返回 `action`，输出
`{ status, workflow, workflow_id, skills, target, problems }`，不创建 run、不写文件。`status` 只表示
没有 error；诊断中的 warning 仍保留在 `problems` 供编排节点展示。

`next` 是下一步子命令模板：不含脚本路径，由驱动技能拼 `node "<skill-dir>/scripts/run.mjs"`；
确定部分（`run_id`、`ticket`、合法分支键）已填入，选择 status / 分支与占位符文本由 agent 负责。
`completed` 恒为数组：无分支一条，有分支每个分支一条。终态不带 `next`。

命令解析遵循「YAML 严格、上报宽松」：workflow YAML 用 `strictObject`，未知字段报错；命令行忽略
未知选项与多余参数，但依赖的字段严格校验（`waiting` 必须有 `--question`、`failed` 必须有
`--error`、`answer` 不能为空、ticket 必须匹配、重复 `--param` 报错）。

`context.yaml` 是节点执行的完整上下文：

```yaml
run_id: ...
workflow: weekly-report
node: { id: draft, name: 整理周报草稿, skill: weekly-draft }
step: 3
workspace_root: /Users/me/project
output_directory: /Users/me/project/.workflow/runs/.../steps/003-draft/output
inputs:
  commits: /abs/.../commits.md
  previous_draft: null
outputs:
  draft: { path: draft.md, type: file, required: true }
branches: []
interactions:
  - { question: ..., answer: ... }
skill_dependencies:
  - { name: antv-g2-chart, path: /abs/.../skills/antv-g2-chart }
```

`answer` 会重写当前 step 的 `context.yaml`，节点技能从文件即可看到完整问答。`skill_dependencies`
是节点 `skill_dependencies` 解析出的技能目录；派发时或重写 context 时找不到任一依赖技能，run 以对应错误停止。

命令错误输出 `{ "error": { "code", "message" } }`，不动状态：

| code | 含义 |
| --- | --- |
| `invalid_input` | 参数 / 上报格式错误、分支键不属于该节点、缺必需参数 |
| `not_found` | 工作流、run、节点不存在 |
| `stale_ticket` | ticket 与 head 不一致 |
| `invalid_state` | 当前状态不允许该操作（对 waiting 的 step `advance`、对 running 的 step `answer`、retry 未执行过的节点） |
| `workflow_invalid` | 工作流定义校验失败 |
| `run_corrupted` | run.json / 快照 / 已记录产物不可信，或违反不变量 |
| `run_locked` | 另一个命令正在写这个 run |
| `internal` | 未预期异常（IO 错误、引擎缺陷） |

错误与 `run_failed` 的分界按顺序三问：调用本身无效或过期 → 抛错；run 数据不可信 →
`run_corrupted`；都不是，是 run 自己走不下去（节点上报 failed、产物不合格、派发时输入无法解析、
达到 `max_visits`）→ 写入 failed step 并返回 `run_failed`。

### 4.5 命令语义

写命令的统一形状：**加锁 → 加载 → 校验调用 → 收集事实（IO）→ 计算事件（纯）→ 落盘 → 生成返回（纯）**。

| 命令 | 语义 |
| --- | --- |
| `start` | 加载工作流并按 `startChecks` 校验（含 `skillExists`、`resolveExternalSkill` 与 id 与文件名一致）、校验标题、解析参数、新建时间线并为入口做派发规划、写快照与 step 目录、提交 |
| `continue` | 只读不加锁：终态返回终态；head running 原样返回 `execute_node`；head waiting 原样返回 `request_input` |
| `advance` | 校验 ticket 与 head 状态、校验上报、扫描产物、计算事件、一次提交；终态 run 直接返回终态结果 |
| `answer` | head 必须是 waiting 且 ticket 匹配；写入回答、head 变回 running、重写 context、返回 `execute_node` |
| `retry` | 节点必须在有效时间线上执行过；该节点最后一个 step 及其后的有效 step 标记 `superseded_by`，再派发一次 |

派发规划（`start` / `advance` / `retry` 共用）：

1. `max_visits` 已达上限 → 产生 failed step（retry 发起的派发跳过此检查）。
2. 解析 `skill_dependencies` 的技能路径；任一不可用 → 产生 failed step。
3. 按有效时间线解析 inputs，收集被引用产物。
4. 复核被引用产物存在且类型正确；不合格 → `run_corrupted`。
5. 输入解析失败（嵌套参数路径不存在）→ 产生 failed step。
6. 否则产生 running step 与 `context.yaml` 内容。

`retry` 的含义是「回到该节点最近一次执行之前重新执行」。旧 step 与产物保留在磁盘，但不再参与
派生与输入解析；不删除任何东西，也不受 run 状态限制（失败、成功、进行中都可回退）。

### 4.6 产物校验

产物类型注册在 `artifacts/kinds.ts`，每种类型一个 `ArtifactKind`：

- `file`：是文件且非空。
- `directory`：是目录且至少含一个非空文件。

扫描规则：路径不存在时，`required` 产物记问题，可选产物跳过；路径存在则必须通过 `inspect`。
派发规划复核被引用产物时复用同一个 `inspect`。

### 4.7 代码分层

```text
protocol      ← 所有层
definition    → protocol
validation    → protocol, definition
run           → protocol
artifacts     → protocol
orchestration → protocol, definition, validation, run, artifacts
cli           → protocol, orchestration
bin           → cli
```

`definition` 与 `run` 互不依赖：输入解析放在 `orchestration/`，避免两边互相引用。
`definition` 只提供机制，不含具体规则：规则形状与执行器（`definition/check.ts`）、校验入口（`inspect.ts`）
都由调用方传入规则组合；单条规则与场景组合都在 `validation/`。
`validation/rules` 不依赖 `validation/conventions`：engine 能否运行一个工作流与宿主命名、文档约定无关，
约定只由 `validation/scenarios.ts` 中需要它的场景（`lint`、bundle 安装）组合进来。
`engine/tests/layering.test.ts` 固化以上方向。

## 5. Board

### 5.1 定位与边界

Board 是只读观察面板：看编排图、看节点实时状态、复制 `/kora-wf` 指令。

做：

- 首页展示工作区、工作流目录与本工作区全部 run，点击进入详情。
- 新建：填写运行标题、选择工作流、填写参数、复制启动指令。
- 按 run 快照画图（含分支、循环、回边），叠加节点状态与执行次数。
- 右侧面板展示节点定义、产物、执行历史。
- 工作流预览：左栏卡片列出工作流目录中的工作流（参数数、运行次数与最近运行时间，与新建下拉同源），
  右侧按当前 YAML 画图，不叠加状态，节点面板只展示定义（入口、skill、出边、产物路径、输入）。
- 生成并复制启动、继续、从节点重跑三类指令。
- engine 写命令成功后自动刷新。

不做：

- 不写 `.workflow/`，不调用 engine 写命令，不在 board 上回答问题或删除 run。
- 不做鉴权、多工作区、数据库、缓存、文件监听或轮询。
- 不预览产物内容。

### 5.2 结构与分层

```text
board/contract/src/
  index.ts       ApiResponse、接口 DTO、领域类型、BoardEvents
  codes.ts       GENERAL_RES_CODE、RUN_RES_CODE、WORKFLOW_RES_CODE、ResCodeItem
  protocol.ts    BOARD_HOST/PORT、API 前缀与 notify 路径、BOARD_EVENT、BoardNotifyRequest

board/server/src/
  errors.ts      BoardError（携带响应码）、errorMessage
  workspace.ts   工作区根、dataDir、工作流目录
  overview.ts    列表页数据
  index.ts       startBoard
  run/
    read.ts      唯一读 .workflow/runs/ 的地方
    query.ts     把 engine 派生结果投影成页面形状
  workflow/
    read.ts      读取工作流目录中的单份定义（只做结构解析）
  events/
    event-bus.ts 按事件名分组的进程内广播
  api/           唯一依赖 hono 的目录
    app.ts       组装 API、静态托管、onError
    routes.ts    5 个接口 + 未知接口 404
    body.ts      读取并校验 JSON 请求体
    response.ts  ApiResult.success / failure
    sse.ts       EventBus → SSE，25s 心跳

board/web/src/
  index.tsx           挂载 RouterProvider
  routes/             / · /runs/:runId · /workflows
  apis/               请求层（统一 Toast）、接口函数、SSE 订阅
  configs/            状态展示配置、主题
  hooks/              use-live-resource（首屏 + SSE 重拉）、use-mount、use-theme
  utils/              指令文本、格式化、cx
  components/
    ui/               不认识业务类型的 UI 原语
    layout/           顶栏外壳
    flow/             流程图、节点面板、执行历史；run 详情与工作流预览共用，不传状态即只看定义
    new-run-dialog.tsx 新建运行弹窗：run 列表与工作流预览共用
  pages/
    run-list/         首页：工作区面板、run 列表、新建弹窗
    run-detail/       run 详情：工具栏、指令弹窗
    workflow-preview/ 工作流预览：左栏卡片列表 + 只读流程图 + 新建运行入口
```

服务端分层由 `board/server/test/board-layers.test.ts` 锁死：

| 层 | 文件 | 允许依赖 |
| --- | --- | --- |
| `base` | `errors.ts`、`workspace.ts` | 无 |
| `domain` | `overview.ts`、`run/`、`workflow/` | base |
| `events` | `events/` | 无 |
| `api` | `api/` | base、domain、events |
| `entry` | `index.ts` | base、domain、events、api |

另外三条：`hono` 只能出现在 `api/`；跨包只能按包名；相对引用不得逃出 `src/`。

### 5.3 读取策略

board 不重复实现 engine 的读取与派生：

| 能力 | 来源 |
| --- | --- |
| 磁盘布局 | `runsDir` / `runPaths` / `isRunId`（`engine/src/run/layout.ts`，经 `engine/src/index.ts`） |
| run 结构版本 | `RUN_SCHEMA_VERSION` |
| 工作流清单 | `listWorkflows`（解析失败、id 与文件名不符的跳过） |
| 单份工作流定义 | `inspectWorkflowText`（规则组合为空，只做结构解析）与 `formatDiagnostic` |
| 派生规则 | `headStep` / `runStatus` / `latestStep` / `latestCompleted` / `visitCount` / `pendingQuestion` |

board 只做形状投影，**不字段级校验 engine 写出的文件**。只挡四类情况：

| 情况 | 响应码 |
| --- | --- |
| run 不存在 | `110101` |
| `run.json` schema 版本不受支持 | `110102` |
| `run.json` 读不出来或不是对象 | `110103` |
| `workflow.json` 读不出来、不是对象或没有 `nodes` 数组 | `110104` |

工作流预览读工作流目录中的 YAML，查找规则与清单一致（文件名即 id）。只做结构解析、不跑图与技能
规则：页面只读展示，能否运行仍由 `start` 完整校验。挡三类情况：

| 情况 | 响应码 |
| --- | --- |
| 未安装 kora-wf 技能，没有工作流目录 | `120101` |
| 文件不存在，或 YAML 中的 id 与文件名不一致 | `120102` |
| 读不出来、YAML 语法或结构不合法 | `120103` |

工作区约定与 engine 宿主适配层一致：

- run 数据根：`<工作目录>/.workflow`，board 只读其中的 `runs/`。
- 工作流目录：先找项目级 `<root>/.agents/skills/kora-wf`，再找用户级
  `<home>/.agents/skills/kora-wf`，不合并两处；都没安装时为 `null`，每次请求重新检查。
- run 详情一律按 `workflow.json` 快照画图，不读当前 YAML；工作流预览只读当前 YAML，
  因此同一工作流在两处可能不同（YAML 修改后只影响新 run）。

### 5.4 HTTP 接口

除 SSE 外一律 POST + JSON 请求体，响应统一为：

```json
{ "code": 0, "msg": "success", "data": {} }
{ "code": 110101, "msg": "run 不存在: <run_id>", "data": null }
```

HTTP 状态恒为 200，结果只看 `code`；未命中 `/api/*` 一律 `code: 4`。

| 接口 | 说明 |
| --- | --- |
| `POST /api/overview` | 一次返回 `workspace { root, workflow_dir }`、工作流列表、本工作区全部 run（按创建时间倒序） |
| `POST /api/run` | body `{ run_id }`；返回快照、完整时间线、每个节点派生状态 |
| `POST /api/workflow` | body `{ workflow_id }`；返回 `{ source, workflow }`，即 YAML 绝对路径与展开默认值后的定义 |
| `POST /api/notify` | engine 上报 body `{ workspace_root, run_id }`；只广播本工作区，不读写磁盘 |
| `GET /api/events` | SSE，事件名 `run-changed`，data 为 `{ run_id }`，25s 心跳 |

响应码：

| code | 常量 | 含义 |
| --- | --- | --- |
| 0 | `GENERAL_RES_CODE.SUCCESS` | 成功 |
| 1 | `GENERAL_RES_CODE.SERVER_ERROR` | 服务内部错误 |
| 3 | `GENERAL_RES_CODE.PARAM_ERROR` | 参数错误 |
| 4 | `GENERAL_RES_CODE.NOT_FOUND` | 接口不存在 |
| 110101 | `RUN_RES_CODE.FIND_RUN_DETAIL.RUN_NOT_FOUND` | run 不存在 |
| 110102 | `...SCHEMA_UNSUPPORTED` | run 版本不受支持，需升级 kora-wf |
| 110103 | `...STATE_INVALID` | run.json 已损坏 |
| 110104 | `...SNAPSHOT_INVALID` | workflow.json 已损坏 |
| 120101 | `WORKFLOW_RES_CODE.FIND_WORKFLOW_DETAIL.WORKFLOW_DIR_MISSING` | 未安装 kora-wf 技能 |
| 120102 | `...WORKFLOW_NOT_FOUND` | 工作流不存在 |
| 120103 | `...WORKFLOW_INVALID` | 工作流定义无法解析 |

前端自身失败用负数码（连不上 `-1`、响应体不合法 `-2`、其他 `-3`），不与服务端冲突。

静态资源：`Accept` 含 `text/html` 的导航请求未命中文件时回退 `index.html`，静态资源缺失仍 404。

### 5.5 实时刷新

1. board 固定监听 `127.0.0.1:4173`，端口被占用时启动失败。
2. engine 的 CLI 层在写命令（`start` / `advance` / `answer` / `retry`）成功后调用
   `notifyBoard(workspaceRoot, runId)`；`continue` 不触发。
3. `notifyBoard` 向 `POST /api/notify` 发请求，超时 300ms；任何失败静默忽略，不影响命令输出与退出码。
4. board 校验 `run_id` 格式，且 `workspace_root` 与自身工作目录一致（不一致直接成功返回，不广播），
   然后经 SSE 广播 `run-changed`。
5. 前端：run 列表与工作流预览在任意 run 变化时都重拉概览；run 详情只在 `run_id` 匹配时重拉；
   SSE 断线重连成功无条件补拉一次。预览页的工作流定义只在切换卡片时拉一次，不订阅 SSE。

board 没有缓存，每次请求直接读磁盘；漏报时刷新页面或重连即可恢复正确状态。

### 5.6 页面

- 路由：`/` 列表页，`/runs/:runId` 详情页，`/workflows` 工作流预览页，未知路径重定向到 `/`。
- 列表页：顶部工作区与工作流目录（可复制）；下方 run 记录，显示状态、运行标题、`workflow_id`、
  当前节点、创建时间，不展示 `run_id`；右上角「新建」，没有可用工作流时禁用。
- 新建弹窗：运行标题（必填）+ 工作流下拉 + 参数表单（无参数不显示）+ 实时生成的启动指令。
- 工作流预览：左栏固定卡片列表，点击切换右侧流程图；每次进入默认第一个，选中项不写入 URL。
  只画当前 YAML 的定义、不叠加状态；右上角「新建运行」复用新建弹窗并预选当前工作流。
- 详情页：顶栏显示运行标题、工作流、`run_id`、状态与继续按钮；`run_id` 只展示不可切换；流程图按快照绘制，
  节点颜色表示状态、角标表示执行次数，回边用虚线。
- 节点面板：定义（名称、id、skill、next / 分支、max_visits）、产物（名称、类型、是否必需、
  实际路径或「未产出」）、执行历史（倒序，含问答、失败原因、分支、产物；作废 step 灰显）。
- 重跑按钮只在该节点有执行记录时可用；弹窗提示会作废该节点最近一次执行及之后所有步骤。

节点状态：

| 状态 | 颜色 | 规则（有效时间线上该节点最近一次 step） |
| --- | --- | --- |
| 未执行 `idle` | 灰 | 无 step |
| 执行中 `running` | 蓝 | `running`；不判断 agent 是否仍存活 |
| 等待回答 `waiting` | 黄 | `waiting`，节点显示警告，面板显示问题原文 |
| 已完成 `completed` | 绿 | `completed`，显示选中的分支 |
| 已失败 `failed` | 红 | `failed`，显示 `error` |

### 5.7 指令生成

| 按钮 | 显示条件 | 指令 |
| --- | --- | --- |
| 启动 | 列表页「新建」或预览页「新建运行」，且有可用工作流 | `/kora-wf` + `workflow: <id>` + `title: <title>` + 可选多行 `param:` |
| 继续 | run 进行中 | `/kora-wf` + `run_id: <run_id>` |
| 重跑 | 该节点在当前 run 有执行记录 | `/kora-wf` + `run_id: <run_id>` + `retry: <node_id>` |

`title:` 必填且只允许单行：去掉首尾空白后为空时禁用复制；标题不会写进 `params`，只写入 `run.json`
供列表与详情展示。

`param:` 只为以下三类参数生成：

1. `required: true`：值非空才生成。
2. 可选且无 `default`：值非空才生成。
3. 有 `default`：与默认值不同才生成；**清空仍生成 `param: key=`**（显式置空）。

字符串默认值原样显示，其他类型显示为 JSON；必填为空时禁用复制；值不允许换行；board 不做类型校验。

## 6. 安装、构建与发布

### 6.1 安装

默认 `kora-wf install` 把 `cli/skills`（仓库 `.agents/skills` 的构建副本）合并到：

- `--scope project`：当前工作目录，即项目级 `.agents/skills/`。
- `--scope user`：用户根目录，即 `~/.agents/skills/`。

不传 `--scope` 时，交互终端询问；非交互或 `--json` 默认 `project`。

行为：

- 同名文件覆盖，目标中额外文件 / 技能 / 工作流保留，不镜像、不清空。
- 缺失目录自动创建，文件先写临时文件再 rename。
- 安装器先预检；任一目标路径类型冲突时零写入，返回 conflict 与退出码 2。
- `--dry-run` 只输出计划；`--json` 输出机器可读结果。

`kora-wf install --from <zip>` 只安装 bundle，不同时装随包技能。来源只接受本地 `.zip` 文件或
http(s) 链接的 zip，目录需先 `kora-wf pack`；zip 解压到系统临时目录，安装结束后清理。格式：

```text
bundle/
  workflow.yaml
  skills/                  可选：workflow 自有适配技能
    <skill-name>/SKILL.md
  external/                可选：skill_dependencies 声明的外部技能快照，保留原名
    <external-skill>/SKILL.md
```

zip 内 `workflow.yaml` 位于根目录，或位于唯一的顶层目录内；打包元数据（`__MACOSX/`、`.DS_Store`、
`._*`、`Thumbs.db`）忽略，路径穿越、符号链接、加密、分卷与 ZIP64 格式拒绝。网络下载跟随重定向，
超时 60 秒、大小上限 100 MB。

bundle 安装规则：

- bundle 只能以 zip 形式安装：`prepareBundleSource` 拒绝目录并提示先 `kora-wf pack`；解压只用
  `node:zlib`，不引入第三方解压依赖。
- workflow 一次执行 engine 的 `bundleChecks`（见 4.2「工作流校验」）：图与引用、`kw-` 命名、保留工作流 id
  `orchestrate` 与保留技能名、节点技能存在于 bundle 或目标范围、bundle 内适配技能的文档契约、
  `skill_dependencies` 的外部技能存在于 `external/`。
- 保留技能名只包含专属于驱动与 `orchestrate` 流程的技能（`kora-wf`、`kw-orchestrate-*`、`kw-node-skill`），
  不等于全部内置技能；其他内置技能名不加入保留名单。
- bundle 的 `skills/` 目录名遵守 `kw-` 命名且不能是保留技能名；`external/` 目录名遵守
  `^[a-z][a-z0-9_-]*$` 且不能是保留技能名，也不能与 `skills/` 重名，每个目录必须含 `SKILL.md`；目标必须先
  安装 kora-wf。
- 安装器先预检全部落位。任一 conflict 时零写入并返回 2；dry-run 与正式安装共用预检。
- 技能目录（包含 bundled 技能与外部技能快照）采用整目录替换，旧文件会删除；workflow 文件最后原子替换。
- `--json` 额外包含 `source`、`workflow_id`、`skills`、`externalSkills`、`replacedSkills`。

`kora-wf pack <bundle> [--output <zip>] [--force] [--json]` 是安装的逆过程：产出可分享的 zip。
打包前按同一套 `bundleChecks` 校验 bundle 自洽，节点技能只认 bundle 内的，外部技能只认
`external/`，不回退已安装技能，也不接受从宿主目录拉取的参数；`external/` 不得包含未被
`skill_dependencies` 引用的技能。外部技能快照原样写入 zip，不额外生成清单或签名。归档写
`workflow.yaml`、`skills/**`、`external/**`，bundle 根目录的其他文件
不进入 zip。输出路径必须以 `.zip`结尾，默认当前目录的 `<workflow id>.zip`。写 zip 只用 `node:zlib`
的 deflate，条目名 UTF-8、时间戳固定，同样的 bundle 得到同样的字节。

工作流只从 kora-wf 技能的 `assets/workflows/` 读取；节点技能从 kora-wf 的同级目录读取；
外部技能由宿主按 `bin.ts` 的技能目录顺序解析并写入 `context.yaml`；
run 状态与产物写入执行命令时工作目录的 `.workflow/runs/`。

### 6.2 构建与发布

```bash
pnpm install --frozen-lockfile   # 根目录一次装齐 engine / cli / board/*
pnpm run typecheck               # 所有包 typecheck
pnpm test                        # 所有包测试 + 包图门禁
pnpm run build                   # = cli release:build
pnpm run pack                    # 构建并打包 cli/possicode-kora-wf-<version>.tgz
```

`release:build` 顺序：

1. `build:web`：rsbuild 构建 `board/web/dist`。
2. `assemble:web`：整目录复制到 `cli/web`。
3. `build`：esbuild 打包 `cli/src/cli.ts` → `cli/dist/cli.js`；内部包 bundle，第三方保持 external，
   并用 metafile 校验产物中的 external import 都在 `cli.dependencies` 里。
4. `build:engine`：esbuild 打包 `engine/src/bin.ts` → `.agents/skills/kora-wf/scripts/run.mjs`。
5. `build:skills`：`.agents/skills` 整目录复制到 `cli/skills`，其中包含
   `kw-orchestrate-generate/assets/node-skill-template.md`。

发布清单：`dist/`、`skills/`、`web/`、`README.md`、`LICENSE`。

### 6.3 开发

```bash
pnpm --filter @possicode/kora-wf-board-web run dev   # 前端 3000，/api 代理到 4173
node cli/dist/cli.js board                           # 当前目录启动 board
```

`board/web` 构建产物只写自己的 `dist`，dev server 开启 `historyApiFallback`。

## 7. 验证

| 范围 | 方式 |
| --- | --- |
| engine | `pnpm --filter @possicode/kora-wf-engine test`（vitest，调度、校验规则、技能契约） |
| board server | `pnpm --filter @possicode/kora-wf-board-server test`（vitest，接口、派生、通知、静态回退、分层） |
| cli | `pnpm --filter @possicode/kora-wf test`（vitest，lint、打包、随包安装、bundle 校验、预检与替换） |
| 包边界 | 根 `pnpm test` 最后的 `scripts/check-package-graph.mjs` |
| 全量 | `pnpm run typecheck && pnpm test && pnpm run build` |

board 手工走查：

1. 未安装 kora-wf 时首页提示安装，「新建」禁用。
2. 新建 → 切换工作流 → 改参数 → 生成的 `param:` 行符合 5.7。
3. 详情页五种状态颜色、`waiting` 显示问题、`failed` 显示原因、产物可复制、作废 step 灰显。
4. 执行一次 engine 写命令后页面自动刷新；重启 board 后 SSE 重连并补拉。
5. board 未启动时执行 engine 命令，不超过 300ms 返回且不阻塞。

orchestrate 手工走查：

1. 从零新建一个使用新技能的周报工作流：确认流程草图、定稿目标和设计；目标缺少质量关卡或定稿确认时，
   review 经 `gaps` 退回 intake。
2. 校验通过后 install 直接安装（只新增内容，无需确认），debug 给出可复制的启动指令。
3. debug 反馈实现问题经 `issues` 回到 design，反馈需求变化经 `requirements` 回到 intake；修改后重新
   安装并再次调试，回复通过后 run 结束，`debug_report` 附发布摘要。
4. edit 已有工作流，只改定义或将某个节点的技能完整更新。
5. 只改定义、没有技能变更时没有 `skills` 产物，bundle 仍可安装并启动。
6. dry-run 会替换其他 workflow 的内容或有冲突时暂停确认；冲突时返回 2 且零写入。
7. `kora-wf` 不在 PATH 时给出手动安装回退；宿主不热加载时新开会话启动。

## 8. 约定

| 约定 | 内容 |
| --- | --- |
| 文件命名 | 源文件一律中划线小写；导出的 React 组件保持 PascalCase |
| import | 相对引用带 `.ts` / `.tsx` 后缀；跨包只走包名 |
| contract | 零外部依赖，不含 `node:*` / DOM 全局；允许 `as const` 常量与类型 |
| 分层 | engine 与 board server 的依赖方向由测试锁死，不靠 review 记忆 |
| 纯函数 | 派生、调度、输入解析、返回生成不碰 IO；IO 集中在命令两端 |
| 单一提交 | 每个写命令最多提交一次 `run.json`，节点完成与下一次派发同批写入 |
| 节点技能 | 从 `kw-orchestrate-generate/assets/node-skill-template.md` 创建；除 `kora-wf` 外使用 `kw-*` 前缀；产物只写名字，路径与类型只在 YAML 声明 |
| 外部技能 | 通过节点 `skill_dependencies` 声明，保留原名与原文；不进入 `skills/`、不检查节点文档契约；bundle 快照位于 `external/`，安装时与节点技能一样整目录替换 |
| 文档 | 本文是唯一设计说明；实现变化同步更新，不保留同主题旧文档 |

## 9. 已废弃，不要沿用

以下内容来自旧文档或旧实现，当前代码已不存在，避免再被引用：

| 旧内容 | 现状 |
| --- | --- |
| v2 状态模型：`nodes[id]`、`current_node_id`、`revision`、`attempt`、`SKIPPED` / `PENDING` | 只追加时间线，全部派生 |
| `workflow_version` 哈希比对 | `start` 写入 `workflow.json` 快照，续跑只读快照 |
| `id == skill` 强制同名 | 取消；`id` 是实例，`skill` 是执行者 |
| 入口按「无入边」推断、拓扑排序、无环要求 | 入口固定 `nodes[0]`，允许循环，校验可达 / 可终止 |
| retry 删除状态与产物 | 时间线回退，旧 step 标记 `superseded_by` 并保留 |
| `DispatchOptions.outputs: reset / keep` | 每个 step 独立目录 |
| `--node` + `--revision` | 统一用 `--ticket` |
| `validateSkills` 直接检查 `SKILL.md` | 宿主注入 `skillExists` |
| board 在 `cli/src/board/`、前端在 `board/src/` | 已拆为 `board/contract` / `server` / `web` |
| `@engine` 别名、`board/src/contract.ts` 的 `export type *` 转发 | 改为 `@possicode/kora-wf-engine` 与 `@possicode/kora-wf-board-contract` |
| board 用 zod 字段级校验 `run.json` / 快照 | 只校验请求体；engine 写出的文件只挡版本与不可读 |
| board 错误码字符串（`not_found` / `invalid_input` / `run_unsupported` …） | 改为 `board/contract/src/codes.ts` 的数字响应码，HTTP 恒 200 |
| `POST /api/notify` 返回 204 | 统一 `{ code: 0, msg: "success", data: null }` |
| `board --port` 选项 | 删除，固定 `4173` |
| rsbuild 直接输出到 `cli/web` | 输出 `board/web/dist`，由 `cli` 复制 |
| npm workspace / 三个 `package-lock.json` / `npm --prefix` | 根 pnpm workspace + 单一 `pnpm-lock.yaml` |
| tsc 构建 cli | esbuild 打包，跨包源码可内联 |
| `docs/` 下的 `board-design.md`、`board-refactor.md`、`board-packages.md`、`engine-v3-design.md` | 已合并为本文并删除，历史见 git |
| `docs/external-skill-adaptation.md` | 已并入 3.5、4.2、6.1 并删除，历史见 git |
