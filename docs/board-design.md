# Kora WF Board 方案

> 状态：已实施（第 7 节 A–D 组全部确认；页面与接口已按「运行记录列表 + run 详情」重构）。
> 目录与包管理：board 已拆为 `contract` / `server` / `web` 三个包，仓库改为 pnpm workspace，
> 详见 `docs/board-packages.md`；本文的 §6 目录与 §7 B6 已按该方案更新。

## 0. 摘要

Board 是工作流观察面板：**看编排图、看节点实时状态、复制 `/kora-wf` 指令**。
它不执行引擎命令、不写任何文件、不存任何状态；真正推进 run 的始终是 agent。

| 维度 | 决定 |
| --- | --- |
| 存储 | 无数据库、无缓存；每次请求直接读工作流 YAML 与 `.workflow/runs/` |
| 写操作 | 不写任何文件。按钮只生成指令，由用户粘贴到 agent 会话 |
| 服务范围 | 仅启动 board 时的工作目录（与 engine 的 `process.cwd()` 一致） |
| 实时性 | engine 写命令成功后上报 board → board 经 SSE 通知前端 → 前端重拉 |
| 读取逻辑 | 复用 engine 的对外入口 `engine/src/index.ts`，board 只做形状投影，不再校验 |
| 启动参数 | board 提供参数表单，生成带参数的启动指令（需扩展指令语法，见 3.5） |
| 前端 | `board/web/`，只用 rsbuild + React 19 + Tailwind 4 + TypeScript，产物输出到 `board/web/dist/`，打包时由 cli 复制到 `cli/web/` |
| 后端 | `board/server/`（Hono），固定监听 `127.0.0.1:4173` |
| 协议 | `board/contract/`，零依赖的 DTO 与线上常量，server / web / engine 共同消费 |

## 1. 目标与边界

### 1.1 目标

- **极简**：一个列表页 + 一个 run 详情页，三个动作（启动、继续、重跑），全部落到复制指令。
- **与 agent 一致**：board 读到的工作流与 run，必须和 agent 实际使用的是同一份。
- **engine 为准**：board 的派生结果只用于展示；与 engine 不一致时以 engine 为准，board 跟进修正。

### 1.2 做 / 不做

做：

- 首页列出工作区、工作流目录与本工作区的 run 记录；点击记录进入 run 详情。
- 右上角「新建」选择工作流、填写参数，复制启动指令。
- 按定义画编排图（含分支、循环）；有 run 时按 run 快照画图并叠加节点状态。
- 实时刷新节点状态。
- 生成并复制 `/kora-wf` 指令：启动（可填参数）、继续、从节点重跑。
- 右侧面板展示节点定义、产物与执行历史。

不做：

- 不调用会改数据的引擎命令（`start` / `advance` / `answer` / `retry`），不写 `.workflow/runs/`。
- 不在 board 上回答问题、推进节点、删除 run。
- 不做鉴权（只监听本机回环地址）；不支持多工作区。

## 2. 现有引擎事实（设计依据）

| 事实 | 出处 | 对 board 的影响 |
| --- | --- | --- |
| run 存于 `<cwd>/.workflow/runs/<run_id>/`，含 `run.json`、`workflow.json` 快照 | `engine/src/run/layout.ts`、`engine/src/bin.ts` | board 必须在同一工作目录启动 |
| 工作流 YAML 只从 `<kora-wf 技能目录>/workflows/` 读取 | `engine/src/bin.ts` | board 要定位已安装的 kora-wf 技能目录 |
| `run.json` 是只追加时间线，当前节点 / run 状态都是派生量 | `engine/src/run/schema.ts`、`engine/src/run/query.ts` | 不需要额外存储，读文件 + 派生即可 |
| `run.json` 带 `schema` 版本号（当前为 3） | `engine/src/run/schema.ts` | board 按版本号判断能否解析，不兼容时提示而不是误读 |
| `run.json` 先写临时文件再 rename，原子替换 | `engine/src/run/store.ts` | 读者不会读到半个文件，board 无需缓存兜底 |
| 续跑只读快照，不再读 YAML | `engine/src/definition/source.ts` | 有 run 时**必须按 `workflow.json` 画图**，不能用当前 YAML |
| 只有执行过的节点能 retry；任意 run 状态都可 retry；不受 `max_visits` 限制 | `engine/src/engine/commands/retry.ts` | 重跑按钮只在节点有执行记录时可用 |
| retry 把目标 step 及之后的 step 标记 `superseded_by`，保留在磁盘 | 同上 | 作废 step 不上图，只在历史中灰显 |
| `continue` 只读；对终态 run 只返回终态结果 | `engine/src/engine/commands/continue.ts` | 继续按钮只在 run 进行中时显示 |
| step 为 `running` 仅表示派发后未上报，不代表 agent 仍在运行 | `engine/src/run/schema.ts` | board 无法判断 agent 是否还活着，不做此判断 |
| 允许循环（如 `verify --rework--> build`），节点可多次执行 | `webapp.yaml` | 图布局要处理回边；节点显示执行次数 |
| `start` 支持 `--param key=value`（可重复），字符串按参数 `default` 的类型解析 | `engine/src/cli/main.ts`、`engine/src/definition/params.ts` | 引擎已具备传参能力，缺的只是 skill 指令语法 |
| skill 目前规定 `start <workflow-name>` 不传参数 | `.agents/skills/kora-wf/SKILL.md` | board 填参数需要先扩展指令语法 |
| engine 不读环境变量、不拼宿主路径，宿主约定由 `bin.ts` 注入 `EngineEnv` | `engine/src/protocol/commands.ts`、`engine/src/bin.ts` | 上报 board 放在 CLI 层，不占 `EngineEnv` |

## 3. 架构

```text
              ① 写命令成功后 POST /api/notify
 engine ─────────────────────────────────────────┐
   │ 写                                           ▼
   ▼                                   board/server (Hono)
 .workflow/runs/ ◀──── ② 每次请求直接读 ────────┤
 kora-wf/workflows/                              │ ③ SSE run-changed
                                                 ▼
                                   board/web (React) ──构建──> board/web/dist ──复制──> cli/web/
```

### 3.1 后端职责

- 定位工作区与工作流目录。
- 读取工作流定义与 run，派生节点状态（自行实现，见 3.2）。
- 接收 engine 上报，经 SSE 广播给前端（见 3.4）。
- 托管前端静态资源；前端路由的导航请求（`Accept` 含 `text/html`）在未命中文件时回退 `index.html`，
  静态资源缺失仍返回 404。

### 3.2 读取与派生（复用 engine 的对外入口）

board 不重复实现读取与派生，统一从 `engine/src/index.ts` 取：

- **磁盘布局**：`runsDir` / `runPaths`（`engine/src/run/layout.ts`）；board 不再自己拼
  `.workflow/runs/<run_id>/run.json`。
- **工作流列表**：`listWorkflows`（`engine/src/definition/source.ts`），扫描 `workflows/*.yaml`，
  解析失败的跳过、`id` 与文件名不一致的跳过；board 只去掉返回里的 `source` 路径。
- **派生规则**：`headStep` / `runStatus` / `latestStep` / `latestCompleted` / `visitCount` /
  `pendingQuestion`（`engine/src/run/query.ts`）；board 的 `run/query.ts` 只把它们投影成页面形状。
- **数据结构**：`RunState`、`Workflow` 等类型直接复用；前端契约是独立的零依赖包
  `board/contract/src/index.ts`（engine 源码依赖 Node，前端 tsconfig 用 `types: []` 屏蔽了
  Node 全局，不能反向引用 engine），server 层把 engine 的返回值赋给这些 DTO，字段漂移会在
  typecheck 时报错。

**board 不再校验 engine 写出的文件**：`run.json`、`workflow.json` 都是 engine 校验后原子写入的，
board 只挡两件事——`schema` 版本不受支持（提示升级 kora-wf），以及文件读不出来 / 不是一个快照
（JSON 解析失败、不是对象、缺少 `nodes` 数组）。字段级校验只有 engine 一份，board 升级时无需跟随。

### 3.3 前端

- 目录：`board/web/`，构建产物输出到 `board/web/dist/`，由 cli 在打包时复制到 `cli/web/`。
- 技术栈：只保留主要框架，即 rsbuild、React 19、Tailwind 4、TypeScript。暂不引入 eslint、
  prettier、stylelint、husky、commitlint、zustand。
- 路由：`react-router` v7 + `BrowserRouter`，`/` 为列表页、`/runs/:runId` 为详情页，未匹配路径重定向到列表页。
- 流程图：`@xyflow/react` + `dagre` 自动布局，回边单独用虚线表示。
- 开发：`rsbuild dev` 通过 proxy 转发 `/api` 到 `127.0.0.1:4173`，并开启 `historyApiFallback`。
- 类型：接口类型在零依赖的 `board/contract/src/index.ts` 定义，前端只引用类型。

### 3.4 实时刷新：engine 上报

流程：

1. board 固定监听 `127.0.0.1:4173`，不再提供 `--port` 选项；端口被占用时启动失败并报错。
2. CLI 层在写命令（`start` / `advance` / `answer` / `retry`）落盘成功后，直接调用
   `engine/src/cli/notify.ts` 的 `notifyBoard(workspaceRoot, runId)`。`choose` / `continue` 不触发。
   不经过 `EngineEnv`：这不是宿主适配，engine 内部也完全不需要知道 board。
3. `notifyBoard` 请求 `POST http://127.0.0.1:4173/api/notify`，
   body 为 `{ "workspace_root": "<cwd>", "run_id": "<id>" }`，超时 300ms，端口可用第三参数覆盖（测试用）。
4. board 收到后校验 `run_id` 格式，且 `workspace_root` 与自身工作目录一致（不一致直接 204 忽略，
   避免其他工作区的 engine 误通知），然后经 SSE 广播 `run-changed { run_id }`。
   board 没有缓存，不需要“刷新后台”，只负责转发通知。
5. 前端收到后：列表页重拉概览（任意 run 都可能改变列表）；详情页只在 `run_id` 与当前 run 一致时
   重拉，断线重连则无条件补拉（期间可能漏过通知）。

约束：

- **上报失败不影响 engine**：连接失败、超时、非 2xx 一律静默忽略，不改变命令输出和退出码。
  board 未启动时连接会立即被拒绝，几乎不增加耗时。
- **engine 核心不认识 board**：通知在 CLI 层（`cli/main.ts` → `cli/notify.ts`）一次完成，
  不进入 `EngineEnv`、不进入 engine 内部；`bin.ts` 只负责组装环境。
- **端口常量两处各一份**：`board/contract/src/protocol.ts` 定义 `BOARD_HOST` / `BOARD_PORT` 与 notify 路径，engine 与 board 共同消费。
- **不监听文件、不轮询**：上报是唯一的实时来源。漏报时（board 运行中途重启、agent 沙箱禁止访问本机网络），
  刷新页面或 SSE 重连后重拉即可得到正确状态，因为 board 每次请求都直接读磁盘。
- **同一时间只能运行一个 board**：固定端口决定了本机只能有一个 board，与「不支持多工作区」一致。

### 3.5 启动参数

指令语法在 `workflow:` 之后增加可重复的 `param:` 行，值取第一个 `=` 之后的整行：

```text
/kora-wf
workflow: webapp
param: project_dir=./my-app
```

对应引擎命令：`start webapp --param project_dir=./my-app`。

需要同步修改：

- `.agents/skills/kora-wf/SKILL.md`：指令表中 `workflow:` 一行补充 `param:`，映射为 `--param`，并要求
  agent 原样传值、保证 shell 引号转义正确；`choose_workflow` 分支仍不传参数。
- `AGENTS.md`：「`workflow:` 不决定工作流参数」改为参数只能通过 `param:` 行显式给出，并补充语法示例。

board 端表单规则：

- 按工作流 `params` 逐项生成输入框，显示 `description`。
- 有 `default` 的预填默认值（字符串原样显示，其他类型显示为 JSON）；`required` 的标必填。
- 只为「值与默认值不同」以及「必填」的参数生成 `param:` 行，指令尽量短。
- 必填项为空时禁用复制。board 不做类型校验，由 engine 在 `start` 时校验。
- 值不允许换行。

## 4. 接口

除 SSE（`GET /api/events`，EventSource 只能用 GET 且无参数）外，接口一律 POST，参数全部走 JSON 请求体，
响应统一包装为 `ApiResponse<T>`（类型见 `board/contract/src/index.ts`）。HTTP 状态恒为 200，
只按 `code` 判断结果：0 成功，非 0 失败。

```json
{ "code": 0, "msg": "success", "data": { } }
{ "code": 110101, "msg": "run 不存在: <run_id>", "data": null }
```

响应码集中定义在 `board/contract/src/codes.ts`，格式参考 task-flow-server：通用码从 0 递增；
业务码为 `MM SS XX`（模块 / 接口 / 具体错误）。

| code | 常量 | 含义 |
| --- | --- | --- |
| 0 | `GENERAL_RES_CODE.SUCCESS` | 成功 |
| 1 | `GENERAL_RES_CODE.SERVER_ERROR` | 服务内部错误（未预期异常） |
| 3 | `GENERAL_RES_CODE.PARAM_ERROR` | 参数错误 |
| 4 | `GENERAL_RES_CODE.NOT_FOUND` | 接口不存在 |
| 110101 | `RUN_RES_CODE.FIND_RUN_DETAIL.RUN_NOT_FOUND` | run 不存在 |
| 110102 | `RUN_RES_CODE.FIND_RUN_DETAIL.SCHEMA_UNSUPPORTED` | run 数据版本不受支持，需升级 kora-wf |
| 110103 | `RUN_RES_CODE.FIND_RUN_DETAIL.STATE_INVALID` | run.json 已损坏 |
| 110104 | `RUN_RES_CODE.FIND_RUN_DETAIL.SNAPSHOT_INVALID` | 工作流快照 workflow.json 已损坏 |

业务代码抛 `new BoardError(<响应码>, 细节?)`，`msg` 为响应码的文案，有细节时追加在 `: ` 之后；
`api/response.ts` 原样写入响应体。前端自身的失败（连不上服务、响应体不合法等）用负数码，不与上表冲突。
SSE 不包装：事件名即类型，`data` 直接是事件数据。

| 接口 | 说明 |
| --- | --- |
| `POST /api/overview` | 列表页一次拿全：`workspace { root, workflow_dir }`、工作流列表（`id`、`description`、`params`）、本工作区全部 run（`run_id`、`workflow_id`、状态、当前节点、`created_at`，按创建时间倒序）；无参数 |
| `POST /api/run` | body `{ run_id }`；工作流快照 + 时间线 + 每个节点的派生状态；版本不兼容或快照不可解析时返回错误 |
| `GET /api/events` | SSE，事件 `run-changed { run_id }` |
| `POST /api/notify` | engine 上报，body `{ workspace_root, run_id }`；工作区不一致时忽略；只广播，不读写磁盘，`data` 为 `null` |

未命中的 `/api/*`（含对上述接口使用其他方法）统一返回 `code: 4`。前端路由由 `BrowserRouter` 处理；
非 API 的导航请求未命中文件时返回 `index.html`，静态资源缺失仍为 HTTP 404（文件服务，不走接口包装）。

## 5. 页面

### 5.1 结构

列表页：

```text
┌─────────────────────────────────────────────────────────────┐
│ kora-wf board                                    [新建]     │
├─────────────────────────────────────────────────────────────┤
│ 工作区      /path/to/workspace                     [复制]   │
│ 工作流目录  .../kora-wf/workflows                  [复制]   │
├─────────────────────────────────────────────────────────────┤
│ 本工作区 run 3                          engine 上报后自动刷新│
│ [进行中] webapp-20261202-093000        当前节点 solution  › │
│          工作流 webapp                        2026/12/2 09:30│
└─────────────────────────────────────────────────────────────┘
```

run 详情页：

```text
┌─────────────────────────────────────────────────────────────┐
│ ← 运行记录  webapp      run <run_id> [复制] [进行中] [继续]  │
├───────────────────────────────────────────┬─────────────────┤
│                                           │ 节点详情         │
│              编排流程图                    │ - 名称 / skill   │
│   (节点颜色 = 状态，角标 = 执行次数)        │ - 分支去向       │
│                                           │ - 产物           │
│                                           │ - 执行历史       │
│                                           │ [重跑]           │
└───────────────────────────────────────────┴─────────────────┘
```

- 路由：`/` 列表页，`/runs/<run_id>` 详情页，未知路径重定向到 `/`；行记录是链接，可新开标签页。
- 列表页：顶部展示工作区与工作流目录（可复制）；下方是本工作区全部 run，按创建时间倒序，
  每条显示状态、`run_id`、`workflow_id`、当前节点、创建时间，点击进入详情。
- 新建：右上角「新建」打开弹窗 → 选择工作流、填写参数 → 复制启动指令；创建成功后 engine 上报，
  列表自动刷新。没有可用工作流时按钮禁用并提示 `kora-wf install`。
- 详情页：`run_id` 只展示不可切换；顶栏显示工作流名称（`id` + 描述），不重复展示列表页的地址。
  有 run 时一律按 `workflow.json` 快照画图并叠加节点状态。

### 5.2 节点状态

| 状态 | 颜色 | 派生规则（有效时间线上该节点最近一次 step） |
| --- | --- | --- |
| 未执行 | 灰 | 无 step |
| 执行中 | 蓝 | `running` |
| 等待回答 | 黄（警告） | `waiting`，节点上显示警告标识，面板中显示问题原文并提示到 agent 会话中回答 |
| 已完成 | 绿 | `completed`，显示选中的分支 |
| 已失败 | 红 | `failed`，显示 `error` |

执行次数取有效时间线上的执行次数；作废 step 只出现在详情面板的历史里，灰显。
`running` 不判断 agent 是否仍在执行。

### 5.3 按钮与指令

指令在前端生成，弹窗中展示多行文本并一键复制，同时显示工作区路径作为提醒。

| 按钮 | 显示条件 | 指令 |
| --- | --- | --- |
| 启动 | 列表页右上角「新建」（有可用工作流） | `/kora-wf`<br>`workflow: <id>`<br>`param: <key>=<value>`（可选，可多行，见 3.5） |
| 继续 | 当前 run 进行中（head 为 `running` / `waiting`） | `/kora-wf`<br>`run_id: <run_id>` |
| 重跑（右侧面板） | 该节点在当前 run 有执行记录 | `/kora-wf`<br>`run_id: <run_id>`<br>`retry: <node_id>` |

弹窗内容：

- 启动：工作流下拉框 + 参数表单（工作流没有 `params` 时不显示表单）+ 实时生成的指令。
- 继续：提示「若 agent 会话已中断，用此指令接续」。
- 重跑：提示「将作废该节点最近一次执行及之后的所有步骤；若 agent 正在执行该 run，其后续提交会失效」。

### 5.4 详情面板

点击节点后在右侧展示，只读：

- **定义**：名称、`id`、`skill`、`next` 或分支去向、`max_visits`。
- **产物**：按节点定义的 `outputs` 逐项列出产物名、类型（file / directory）、是否必需；
  该节点最近一次完成的执行已产出的，显示实际绝对路径（可复制），未产出的标「未产出」。
  不预览产物内容，不新增读文件接口。
- **执行历史**：该节点的全部 step，按 `seq` 倒序：状态、开始 / 结束时间、选中的分支、
  失败原因、问答记录（问题与回答）、该次产出的产物路径；作废 step 灰显并标注被哪次重跑作废。
- **重跑**：该节点在当前 run 有执行记录时可用，点击打开指令弹窗。

## 6. 模块划分

```text
engine/src/
  index.ts                     对外入口：磁盘布局、run 结构与派生、工作流清单与类型（board 唯一依赖点）
  cli/notify.ts                notifyBoard：地址、路径与请求体取自 board/contract（固定端口与超时都在这里）
  cli/main.ts                  写命令成功后调用 notifyBoard
  tests/notify.test.ts         通知时机、请求内容、board 未启动时的容错
.agents/skills/kora-wf/SKILL.md  指令表增加 param:
AGENTS.md                      语法说明增加 param:
pnpm-workspace.yaml            workspace 与共享依赖 catalog（engine / cli / board/*）
scripts/check-package-graph.mjs  包图门禁：每个包只能 import 白名单里的包
cli/                           唯一发布物 @possicode/kora-wf
  esbuild.config.mjs           esbuild 打包 dist/cli.js；内部包 bundle，第三方依赖保持 external
  scripts/assemble-web.mjs     把 board/web/dist 复制到 cli/web
  src/commands/board.ts        去掉 --port 选项，从 board/server 引入 startBoard
  src/commands/install.ts      安装命令
  src/installer.ts             安装器
  src/scope.ts                 安装级别
  web/                         前端构建产物（git 忽略，prepack 时由 assemble-web 生成）
board/                         board 功能，整体不发布
  contract/                    零依赖协议内核
    src/index.ts               ApiResponse 与接口 / 领域类型、BoardEvents
    src/codes.ts               响应码常量：GENERAL_RES_CODE、RUN_RES_CODE
    src/protocol.ts            BOARD_HOST/PORT、/api 路径、BOARD_EVENT、BoardNotifyRequest
  server/                      board 服务端包
    src/errors.ts              BoardError（携带响应码）、errorMessage
    src/workspace.ts           工作区约定：工作区根、工作流目录（run 路径与派生都来自 engine）
    src/overview.ts            列表页数据：工作区 + 工作流 + run 一次读出
    src/run/
      read.ts                  run 列表与详情读取（唯一读 .workflow/runs/ 的地方，不校验结构）
      query.ts                 投影：engine 的派生结果 → 页面形状
    src/events/
      event-bus.ts             按事件名分组的进程内广播（事件表见 contract 的 BoardEvents）
    src/api/                   唯一依赖 hono 的目录
      app.ts                   createBoardApp：挂载 /api、静态托管、onError
      routes.ts                /api 路由表：4 个接口 + 未知接口 404
      body.ts                  readBody：读取并校验 JSON 请求体
      response.ts              ApiResult.success / failure：统一响应包装
      sse.ts                   GET /api/events：EventBus → SSE，25s 心跳
    src/index.ts               startBoard：固定端口 4173；前端未构建时告警
    test/board.test.ts         接口、派生规则与通知过滤
    test/board-layers.test.ts  模块依赖方向（hono 只在 api/，跨包只走包名）
  web/                         React 前端
    rsbuild.config.ts          产物输出到 dist，dev 代理 /api 到 4173
    src/
      main.tsx                 BrowserRouter + 挂载
      app.tsx                  顶栏 + 路由表（/ 与 /runs/:runId）
      api.ts                   postJson、ApiFailure、subscribeRunChanges
      command.ts               /kora-wf 指令与参数默认值
      status.ts                节点 / run 状态文案与配色
      format.ts                时间格式化
      hooks/
        use-query.ts           通用加载 hook → Loadable<T>
        use-run-changes.ts     SSE 订阅 → 重拉信号
      ui/                      UI 原语，不 import contract
      run-list/                首页与新建运行
      run-detail/              详情页、右侧面板、执行历史、指令弹窗
      flow/                    ReactFlow 容器、布局纯函数、节点
```

开发与构建：

```bash
pnpm install                                            # 根目录一次装齐所有 workspace 依赖
pnpm run build                                          # 前端 → 组装 cli/web → cli → engine → skills
node cli/dist/cli.js board                              # 在当前目录启动 board
pnpm --filter @possicode/kora-wf-board-web run dev      # 前端开发，需同时运行 board 服务
```

## 7. 问题与决定

### A. 范围与交互（已确认）

| # | 问题 | 决定 |
| --- | --- | --- |
| A1 | 同一工作流有多个 run 时如何选择？ | 列表页直接列出全部 run 记录，点击进入；详情页 `run_id` 只展示，不再提供下拉切换（首版为 run 下拉框，已调整） |
| A2 | 首页形态？ | 首页即运行记录列表（工作区 + 工作流目录 + run 记录），右上角「新建」；首版的“工作流选择页 / 只有一个时直接进入”已取消 |
| A3 | 节点状态粒度？ | 按建议：5 种状态 + 执行次数；作废 step 不上图，仅在历史中灰显（见 5.2） |
| A4 | `running` 可能已无人执行，是否提示？ | 按建议：不判断，仅在「继续」弹窗中提示可用于接续中断的会话（见 5.3） |
| A5 | 详情面板深度？是否预览产物内容？ | 不预览产物内容，但要展示产物：产物名、类型、是否必需、实际路径（见 5.4） |
| A6 | 等待回答时 board 如何展示？ | 节点用黄色警告样式；面板显示问题原文，提示到 agent 会话中回答（见 5.2） |
| A7 | 重跑的风险提示？包括 agent 正在执行时重跑会导致其提交报 `STALE_TICKET` | 按建议：弹窗中一句提示即可（见 5.3） |

### B. 技术（已确认）

| # | 问题 | 决定 |
| --- | --- | --- |
| B1 | board 如何复用 engine 读取逻辑？ | ④ 直接复用 engine 的对外入口：磁盘布局、`run.json` 结构与派生、工作流清单只有 engine 一份，board 只做形状投影，也不再校验 engine 写出的文件。cli 因此改为 esbuild 打包（tsc 的 `rootDir` 装不下跨包源码），见 3.2 |
| B2 | 工作流目录定位？ | 按建议：项目级 `<cwd>/.agents/skills` 优先，其次用户级 `~/.agents/skills`；不合并两处 |
| B3 | 实时机制？ | engine 写命令成功后上报 board，board 经 SSE 通知前端；不监听文件、不轮询（见 3.4） |
| B4 | 图布局依赖？ | 按建议：`@xyflow/react` + `dagre`，回边用虚线 |
| B5 | 前端目录名与技术栈？ | 目录 `board/`；只要主要框架 rsbuild、React 19、Tailwind 4、TypeScript，暂不引入任何 lint / 格式化工具（见 3.3） |
| B6 | 前后端类型共享方式？ | 已由 `docs/board-packages.md` 取代：独立零依赖 `board/contract` 包，server / web / engine 共同消费 |
| B7 | 前端路由？ | `react-router` v7 + `BrowserRouter`；服务端对导航请求回退 `index.html`（首版为自建 URL 参数，已调整） |

### C. 范围（已确认）

| # | 事项 | 决定 |
| --- | --- | --- |
| C1 | board 上填写启动参数 | 需要（见 3.5，涉及 D1） |
| C2 | board 上回答问题、推进节点、删除 run | 不做 |
| C3 | 鉴权、多工作区 | 不做 |

### D. 实施引出的问题（已确认）

| # | 问题 | 决定 |
| --- | --- | --- |
| D1 | 启动参数的指令语法？会改变 AGENTS.md 中「只展示四种语法」「`workflow:` 不决定参数」的约定 | 按建议：在 `workflow:` 后增加可重复的 `param: <key>=<value>` 行，不新增第五种语法（见 3.5） |
| D2 | engine 如何找到 board？ | 固定端口 `4173`：board 去掉 `--port` 选项，engine 直接上报到该端口；上报带 `workspace_root`，board 只处理本工作区的通知（见 3.4） |
| D3 | engine 上报超时时间？ | 按建议：300ms，宁可漏报也不拖慢 agent |
