# Board 重构方案

> 目录与包管理（2026-12-03）：本文的目录划分与 npm 命令已由 `docs/board-packages.md` 取代，
> board 现为 `board/contract` / `board/server` / `board/web` 三个包，仓库统一使用 pnpm workspace。
> 本文其余重构结论继续有效，原文保留作历史记录。

> 后续变更（2026-12-03）：board 改为复用 engine 的对外入口 `engine/src/index.ts`，
> 本文第 3.2 节的 `run/schema.ts`、`workflow/` 目录与两份 zod schema 已删除，
> 校验只剩 engine 一份；`cli` 构建改为 esbuild 打包。见 `docs/board-design.md` §3.2。
>
> 状态：已实施（R1–R6 已落地，步骤见第 5 节）。验证：`cli` typecheck 通过、17 个测试通过
> （含新增的 `board-layers.test.ts` 2 条）、`board` typecheck 与 build 通过（2026-12-02，
> 分支 `feature/kora-wf_board_jiahaoxia`）。
>
> 实施中的两处小调整：`cli/tsconfig.json` 的 `lib` 由 `ES2022` 提升到 `ES2023`（与 engine 一致，
> 供派生逻辑使用 `findLast`）；`index.ts` 保留 `EADDRINUSE` 的专用提示，只把兜底分支换成
> `errors.ts` 的 `errorMessage`，避免丢掉可操作的启动失败说明。

## 0. 摘要

board 功能正常，但代码组织有问题：同一件事有多种写法，校验靠 `fail` 回调层层传递，前后端都没有分层约束，
前端文件命名与仓库其他部分不一致。**本次只重构，不改功能。**

| 维度 | 现状 | 重构后 |
| --- | --- | --- |
| 服务端 | 21 个文件；`routes/` 8 个文件里一半是胶水；手写校验 + `fail` 回调 | 12 个文件；接口收敛到 `app.ts`；校验改用 zod（与 engine 一致） |
| 前端 | 15 个文件，组件全大驼峰；`api.ts` 一文件三职责；`FlowGraph.tsx` 202 行 | 25 个文件，全部中划线；按 `ui / hooks / 页面 / flow` 分目录；单文件不超过约 110 行 |
| 契约 | `types.ts` 混放接口 DTO、领域模型、错误码；前端在 `api.ts` 里转发 | 改名 `contract.ts`，只含类型；前端只在 `src/contract.ts` 一处跨包引用 |
| 分层 | 无约束（`events.ts` 就这样把 `hono` 带进了领域对象） | 服务端 `board-layers.test.ts` 用白名单锁死 import 方向（同 engine） |
| 重复 | 指令弹窗的「工作目录 + 复制 + 指令块」写了两遍；两页各有一个 `Centered` | 各抽成一个 `ui/` 组件 |

**硬约束：行为不变。** 接口形状、错误码与 HTTP 状态、派生规则、页面文案、状态颜色全部保持；
`cli/test/board.test.ts` 的 15 条用例只允许改 import 路径，断言一条不动。

已确认的决定：

| # | 决定 |
| --- | --- |
| R1 | `cli` 新增 `zod ^4.6.7`（与 engine 同版本），服务端校验统一改用它 |
| R2 | 只改两个页面组件的导出名（`RunListPage`、`RunDetailPage`），其余导出名不变 |
| R3 | 不抽共享包，维持 `board-design.md` B6；跨包引用收成 `board/src/contract.ts` 一行 |
| R4 | 前端本次不引入 vitest，纯逻辑靠 typecheck 与手工走查 |
| R5 | 产物 `type` 非 `file` / `directory` 时报 `run_invalid`，不再回退为 `file` |
| R6 | 有默认值的可选参数被清空时，仍生成 `param: key=`（显式置空），保持现状 |

## 1. 规范基准

不按个人偏好，而是把 board 拉回仓库里已有的两条线。

### 1.1 engine 的写法

| 规范 | engine 出处 | board 现状 |
| --- | --- | --- |
| 外部输入（YAML、`run.json`）用 zod 解析 | `definition/schema.ts`、`run/schema.ts` | 手写 `isRecord` / `requiredString` / `fail` 回调 |
| 读写与纯派生分开 | `run/store.ts` 负责 IO，`run/query.ts` 全是纯函数 | `run/query.ts` 同时拼路径、读文件、派生 |
| 错误码集中声明 | `protocol/errors.ts` | 码在 `types.ts`，HTTP 映射在 `app.ts`，`messageOf` / `describeError` 两份同义函数 |
| 分层由测试锁死 | `tests/layering.test.ts` | 无 |
| 边界层一个文件容纳多条命令 | `cli/main.ts`（138 行 6 条命令） | 4 个接口拆成 4 个文件，每个 8–26 行 |

### 1.2 文件命名

仓库里除 `board/src` 外，所有源文件都是中划线小写（`cli/src/commands/board.ts`、`engine/src/run/schema.ts`，
已用 `find` 确认无大驼峰文件）。本次统一为 **文件名中划线小写，导出的组件名保持 PascalCase**。

### 1.3 本次新增的约定

1. **一个文件只有一个变更理由。**
2. **纯逻辑与 React 分开**：`.ts` 放类型、常量、纯函数、hook；`.tsx` 只放组件。
3. **UI 原语不认识业务**：`ui/` 下的组件不 import `contract.ts`。
4. **跨包引用只有一处**：前端只有 `src/contract.ts` 引用 `cli/`。

## 2. 现状问题清单

### P0 结构

| # | 问题 | 证据 |
| --- | --- | --- |
| P0-1 | 校验靠 `fail: (message) => never` 回调层层传递，6 个解析函数互相传递 | `json.ts:10-29`、`workflow/parse.ts:39-120`、`run/state.ts:39-111` |
| P0-2 | `run/query.ts` 同时做路径拼接、读文件、状态派生 | `run/query.ts:23-66` 是 IO，`68-118` 是派生 |
| P0-3 | `routes/` 下 `index.ts` / `context.ts` / `body.ts` 是纯胶水；`overview.ts` / `run.ts` 各约 10 行 | `routes/*` |
| P0-4 | 领域对象依赖 HTTP 框架：`RunEvents.stream(c: Context)` | `events.ts:1-2,24-41` |
| P0-5 | 前端 8 个组件文件全大驼峰 | `board/src/components/*.tsx` |
| P0-6 | `api.ts` 一文件三职责：fetch 封装、两个 React hook、类型转发 | `board/src/api.ts` |
| P0-7 | 无分层约束 | —— |

### P1 可读性

| # | 问题 | 证据 |
| --- | --- | --- |
| P1-1 | 磁盘路径约定散落三处 | `workspace.ts:19`、`run/query.ts:24,45-50`、`workflow/read.ts:24` |
| P1-2 | `types.ts` 混放接口 DTO、领域模型、错误码、SSE 事件 | `types.ts` |
| P1-3 | 指令弹窗的「工作目录 + 复制 + 指令块」重复 | `NewRunDialog.tsx:80-88`、`CommandDialog.tsx:33-41` |
| P1-4 | `startCommand` 的判断 `value !== defaultText(spec) && !(value === "" && !hasDefault)` 双重否定，难以读懂 | `command.ts:24-27` |
| P1-5 | `NewRunDialog` 的 `initialValues` 与 `command.ts` 的 `defaultText` 是同一个概念的两半 | `NewRunDialog.tsx:13-17` |
| P1-6 | `FlowGraph.tsx` 202 行：布局算法、两个节点组件、ReactFlow 配置放在一起 | `FlowGraph.tsx` |
| P1-7 | `NodePanel.tsx` 196 行：面板 + `StepItem` + `PathLine` + `Section` + `Field` + `Tag` | `NodePanel.tsx` |
| P1-8 | `NODE_STATUS` 同时用于节点和 step，命名只说了一半；`status.tsx` 是常量文件却带 JSX | `status.tsx`、`NodePanel.tsx:135` |
| P1-9 | 页面组件命名不对称：`RunList` 与 `RunDetailView` | `App.tsx:15-16` |
| P1-10 | 两页各写一份 `Centered` | `RunList.tsx:133`、`RunDetailView.tsx:100` |

### P2 细节

| # | 问题 |
| --- | --- |
| P2-1 | `index.ts` 的 `describeError` 与 `errors.ts` 的 `messageOf` 同义 |
| P2-2 | `deriveNodes` 对每个节点 `filter` 两遍；engine 是 `findLast` |
| P2-3 | `resolveWorkflowDir` 与 `createWorkspace` 同文件但注释只解释了一半约定 |
| P2-4 | `useJson` 用 `JSON.stringify([path, body])` 造缓存 key，调用方需要自己保证 body 稳定 |

## 3. 服务端设计（`cli/src/board/`）

### 3.1 分层

```text
contract   纯类型：接口契约 + 领域类型。不 import 任何文件，不含运行时代码
   ↑
base       errors.ts（错误码 → HTTP 状态）、workspace.ts（磁盘约定）
   ↑
domain     run/、workflow/：schema → read → query
   ↑
server     event-bus.ts（进程内广播）、sse.ts、app.ts（Hono）
   ↑
entry      index.ts：startBoard
```

| 层 | 文件 | 允许 import |
| --- | --- | --- |
| contract | `contract.ts` | —— |
| base | `errors.ts`、`workspace.ts` | contract |
| domain | `run/*`、`workflow/*` | contract、base |
| server | `event-bus.ts`、`sse.ts`、`app.ts` | contract、base、domain |
| entry | `index.ts` | 全部 |

`cli/test/board-layers.test.ts` 按上表校验，写法照搬 `engine/tests/layering.test.ts`。另加一条：
`hono` 只能出现在 server 层。

### 3.2 目录

```text
cli/src/board/
  index.ts             startBoard：监听 127.0.0.1:4173、打印地址、前端未构建告警、启动失败写 stderr
  app.ts               createBoardApp：4 个接口、静态托管与 SPA 回退、错误映射
  sse.ts               streamRunEvents：EventBus → SSE 响应，25s 心跳
  event-bus.ts         EventBus：subscribe / publish，不依赖 hono
  contract.ts          接口与领域类型（前端唯一引用对象）
  errors.ts            BoardError、HTTP 状态映射、errorMessage
  workspace.ts         Workspace、resolveWorkflowDir、run 目录与文件路径
  run/
    schema.ts          zod：runStateSchema、RUN_SCHEMA_VERSION、isRunId
    read.ts            listRunSummaries、loadRun（唯一读 .workflow/runs/ 的地方）
    query.ts           纯派生：activeSteps、headStep、runStatus、summarize、nodeStates
  workflow/
    schema.ts          zod：workflowSchema、paramsSchema
    read.ts            listWorkflowSummaries、parseSnapshot
```

21 → 12 个文件。删除：`routes/`（8 个）、`json.ts`、`run/id.ts`（并入 `run/schema.ts`）、
`run/state.ts`（拆进 `run/schema.ts` + `run/read.ts`）、`workflow/parse.ts`（被 `workflow/schema.ts` 取代）、
`types.ts`（改名 `contract.ts`）、`events.ts`（拆成 `event-bus.ts` + `sse.ts`）。

### 3.3 关键设计

**（1）`contract.ts` 只含类型**

前端通过 `import type` 引用，所以这里**不能有 enum 或任何运行时值**，状态一律用字符串联合
（与现在一致）。文件用分隔注释分两段：

```ts
// ─── 接口 ──────────────────────────────────────────────────────────────────
export type RunStatus = "active" | "succeeded" | "failed";
export type StepStatus = "running" | "waiting" | "completed" | "failed";
export type NodeStatus = "idle" | StepStatus;
export type ApiErrorCode = "not_found" | "invalid_input" | "workflow_invalid" | "run_unsupported" | "run_invalid";
export interface BoardOverview { ... }
export interface RunSummary { ... }
export interface RunDetail extends RunSummary { ... }
export interface NodeState { ... }
export interface ApiError { ... }
export interface RunChangedEvent { ... }

// ─── 领域类型（RunDetail 内嵌） ────────────────────────────────────────────
export interface WorkflowDefinition { ... }
export interface WorkflowNode { ... }
export interface Step { ... }
...
```

改名理由：它是服务端与前端之间的契约，`types.ts` 这个名字说不出这一点。共享方式维持
`docs/board-design.md` B6 的决定，不建共享包。

**（2）zod 取代手写校验**

`cli` 新增 `zod ^4.6.7`（与 engine 同版本）。`run.json` 和工作流 YAML 都是外部文件，用 zod 解析是仓库的既有做法，
board 是唯一手写校验的地方。

`workflow/schema.ts`（只取画图所需字段；用 `looseObject` 忽略 engine 新增的字段，如快照里的 `inputs`）：

```ts
const paramSchema = z.looseObject({
  default: z.json().optional(),
  required: z.boolean().optional(),
  description: z.string().optional(),
});

export const paramsSchema = z.record(z.string(), paramSchema).nullish().transform((v) => v ?? {});

const outputSchema = z.looseObject({
  path: z.string().min(1),
  type: z.enum(["file", "directory"]).default("file"),
  required: z.boolean().default(true),
});

const nodeSchema = z.looseObject({
  id: z.string().min(1),
  name: z.string().optional(),
  skill: z.string().min(1),
  next: z.string().optional(),
  branch: z.record(z.string(), z.string()).optional(),
  max_visits: z.number().optional(),
  outputs: z.record(z.string(), outputSchema).default({}),
});

export const workflowSchema = z.looseObject({
  id: z.string().min(1),
  description: z.string().optional(),
  params: paramsSchema,
  nodes: z.array(nodeSchema).min(1),
});
```

`run/schema.ts`（字段与 engine `runStateSchema` 对齐；版本号是 board 自己的常量，engine 升级时人工同步）：

```ts
export const RUN_SCHEMA_VERSION = 3;

/** 同 engine/src/run/layout.ts：run id 同时用作目录名，规则收紧以防路径穿越。 */
const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9-]*$/;
export function isRunId(value: unknown): value is string { ... }

const stepSchema = z.object({ seq, node, status: z.enum([...]), started_at, finished_at?, interactions, outputs?, branch?, error?, superseded_by? });
export const runStateSchema = z.object({ schema: z.literal(RUN_SCHEMA_VERSION), run_id, workflow_id, workspace_root, params, created_at, steps });
```

zod 的报错用 `z.prettifyError` 转成文本，带字段路径（如 `✖ Invalid input → at steps[2].seq`），
替代现在每个字段手写的 `fail("...")`。

需要对齐的两处现有行为：

- 产物 `type` 不是 `directory` 时，现在会回退为 `file`（`run/state.ts:107`）；engine 只会写这两个值，
  改为 `z.enum(["file", "directory"])` 严格校验，非法值报 `run_invalid`。这是本次唯一的收紧。
- 工作流的 `name` / `next` / `description` 为空串时，现在会被丢弃（`if (name)`）。schema 不加 `min(1)`，
  在映射时沿用现有写法（`...(description ? { description } : {})`、`next || undefined`），行为不变。

**（3）IO 与派生分开**

`run/query.ts` 只剩纯函数，签名里没有路径与 fs，结构对齐 engine `run/query.ts`：

```ts
export function activeSteps(steps: readonly Step[]): Step[]
export function headStep(state: RunState): Step               // 无有效 step 时抛 run_invalid
export function runStatus(head: Step): RunStatus
export function summarize(state: RunState): RunSummary
export function nodeStates(workflow: WorkflowDefinition, steps: readonly Step[]): Record<string, NodeState>
```

`nodeStates` 每个节点用 `findLast` 取最近一次与最近一次完成，与 engine `latestStep` / `latestCompleted` 写法一致。

`run/read.ts` 只做磁盘，错误语义保持现在的四种：

```ts
export async function listRunSummaries(workspace: Workspace): Promise<RunSummary[]>  // 坏 run 跳过
export async function loadRun(workspace: Workspace, runId: string): Promise<RunDetail>
// 非法 id → invalid_input；不存在 → not_found；schema 版本不符 → run_unsupported；其余解析失败 → run_invalid
```

**（4）磁盘约定集中到 `workspace.ts`**

```ts
export interface Workspace { root: string; home: string; runsDir: string; }
export function createWorkspace(root: string, home = os.homedir()): Workspace
export function resolveWorkflowDir(workspace: Workspace): string | null
export function runFiles(workspace: Workspace, runId: string): { state: string; snapshot: string }
```

`dataDir` 改为直接给出 `runsDir`，因为 board 只用到 `runs/`。`run/read.ts`、`workflow/read.ts` 不再自己 `path.join`。

**（5）接口收敛到 `app.ts`**

```ts
export function createBoardApp({ workspace, bus, staticRoot }: BoardAppOptions): Hono {
  const app = new Hono();

  app.post("/api/overview", async (c) => c.json<BoardOverview>(await readOverview(workspace)));
  app.post("/api/run", async (c) => {
    const { run_id } = await readBody(c, runRequestSchema);
    return c.json<RunDetail>(await loadRun(workspace, run_id));
  });
  app.post("/api/notify", async (c) => {
    const body = await readBody(c, notifySchema);
    // 固定端口下其他工作区的 engine 也会通知到这里，只处理本工作区的
    if (path.resolve(body.workspace_root) === workspace.root) bus.publish({ run_id: body.run_id });
    return c.body(null, 204);
  });
  app.get("/api/events", (c) => streamRunEvents(c, bus));
  app.all("/api/*", () => { throw new BoardError("not_found", "Unknown API"); });

  if (staticRoot) serveFrontend(app, staticRoot);
  app.onError(toErrorResponse);
  return app;
}
```

请求体也用 zod 校验（`readBody(c, schema)`，失败抛 `invalid_input`），替代 `routes/body.ts` 的 `invalidInput` 回调。
预计约 100 行。

**（6）`EventBus` 与 SSE 分开**

```ts
// event-bus.ts：不依赖 hono，可单测
export class EventBus {
  subscribe(listener: (event: RunChangedEvent) => void): () => void
  publish(event: RunChangedEvent): void
}

// sse.ts：唯一处理 SSE 帧和心跳的地方
export function streamRunEvents(c: Context, bus: EventBus): Response
```

类名从 `RunEvents` 改为 `EventBus`，避免与 `GET /api/events`、engine 的 `RunEvent` 混淆。

**（7）错误集中到 `errors.ts`**

```ts
export class BoardError extends Error { constructor(readonly code: ApiErrorCode, message: string) }
export const HTTP_STATUS: Record<ApiErrorCode, ContentfulStatusCode> = { not_found: 404, invalid_input: 400, ... };
export function errorMessage(error: unknown): string   // 取代 messageOf 与 describeError
```

`errors.ts` 在 base 层，依赖 `hono/utils/http-status` 的**类型**，不违反「hono 只在 server 层」——
测试里对 `import type` 放行。

## 4. 前端设计（`board/src/`）

### 4.1 目录

```text
board/src/
  main.tsx                     挂载 + BrowserRouter（原 index.tsx）
  app.tsx                      顶栏 + 路由表（原 App.tsx）
  index.css
  env.d.ts
  contract.ts                  唯一跨包引用：export type * from "../../cli/src/board/contract.ts"
  api.ts                       postJson、ApiFailure、subscribeRunChanges
  command.ts                   /kora-wf 指令与参数默认值
  status.ts                    状态文案与样式（原 status.tsx，去掉 JSX）
  format.ts                    formatTime
  hooks/
    use-query.ts               通用加载 hook → Loadable<T>
    use-run-changes.ts         SSE 订阅 → 重拉信号
  ui/                          UI 原语，不 import contract.ts
    modal.tsx
    copy-button.tsx            CopyButton、PathLine
    command-block.tsx          工作目录提示 + 复制 + 指令块（两个弹窗共用）
    badge.tsx                  Badge、Tag
    empty-state.tsx            居中的加载 / 空态 / 错误提示（取代两份 Centered）
  run-list/
    run-list-page.tsx          首页（原 RunList）
    workspace-panel.tsx        工作区 / 工作流目录两行（原 AddressPanel）
    new-run-dialog.tsx
  run-detail/
    run-detail-page.tsx        详情页编排（原 RunDetailView）
    run-toolbar.tsx            返回、工作流名、run_id、状态、继续
    node-panel.tsx             右侧面板：提示、定义、产物
    step-history.tsx           执行历史（原 NodePanel 内的 StepItem）
    command-dialog.tsx
  flow/
    flow-graph.tsx             ReactFlow 容器
    flow-layout.ts             纯函数：边生成、回边识别、dagre 布局
    flow-nodes.tsx             StepNode、EndNode
```

15 → 25 个文件，最大文件从 202 行降到约 110 行。页面文件名带目录前缀（`run-list-page.tsx` 而不是 `page.tsx`），
编辑器标签页与报错堆栈里一眼能分清。

依赖方向（目录级）：`ui/` ← `flow/` ← `run-detail/`；`ui/` ← `run-list/`；业务目录之间不互相 import；
`hooks/` 只依赖 `api.ts`。前端不引入测试框架，方向靠 review 保证。

旧 → 新对照：

| 旧 | 新 |
| --- | --- |
| `index.tsx` | `main.tsx` |
| `App.tsx` | `app.tsx` |
| `api.ts` | `api.ts` + `contract.ts` + `hooks/*` |
| `status.tsx` | `status.ts` + `format.ts` + `ui/badge.tsx` |
| `command.ts` | `command.ts`（逻辑收敛，见 4.2(3)） |
| `components/RunList.tsx` | `run-list/run-list-page.tsx` + `workspace-panel.tsx` |
| `components/NewRunDialog.tsx` | `run-list/new-run-dialog.tsx` |
| `components/RunDetailView.tsx` | `run-detail/run-detail-page.tsx` + `run-toolbar.tsx` |
| `components/NodePanel.tsx` | `run-detail/node-panel.tsx` + `step-history.tsx` |
| `components/CommandDialog.tsx` | `run-detail/command-dialog.tsx` |
| `components/FlowGraph.tsx` | `flow/flow-graph.tsx` + `flow-layout.ts` + `flow-nodes.tsx` |
| `components/Modal.tsx` | `ui/modal.tsx` |
| `components/CopyButton.tsx` | `ui/copy-button.tsx` |

组件导出名：`RunList` → `RunListPage`，`RunDetailView` → `RunDetailPage`，其余不变。

### 4.2 关键设计

**（1）`api.ts` 只做传输**

```ts
export class ApiFailure extends Error { constructor(readonly code: string, message: string) }
export async function postJson<T>(path: string, body: Record<string, unknown> = {}): Promise<T>
/** 订阅 run 变化；runId 为 null 时任意 run 都触发；断线重连成功也触发一次。返回取消函数。 */
export function subscribeRunChanges(runId: string | null, onChange: () => void): () => void
```

去掉只有两个字段的 `ApiRequest` 包装对象。`EventSource` 的细节从 hook 移到这里，hook 只管 React 状态。

**（2）hook 用显式 key**

```ts
export type Loadable<T> =
  | { state: "loading" }
  | { state: "ready"; data: T }
  | { state: "error"; error: ApiFailure };

export function useQuery<T>(key: string, load: () => Promise<T>, refresh: number): Loadable<T>
export function useRunChanges(runId: string | null): number
```

页面写法：

```ts
const refresh = useRunChanges(runId);
const run = useQuery(`run:${runId}`, () => postJson<RunDetail>("/api/run", { run_id: runId }), refresh);
```

`load` 存在 ref 里，effect 只依赖 `[key, refresh]`，调用方不必写 `useCallback`。
保留现有两个行为：key 变化后立即回到 `loading`、不展示旧数据；刷新期间保留上次结果不闪烁；过期响应丢弃。

**（3）`command.ts` 收敛参数逻辑**

```ts
export function defaultValues(params: Record<string, ParamSpec>): Record<string, string>
export function missingParams(params: Record<string, ParamSpec>, values: Record<string, string>): string[]
export function startCommand(workflowId: string, params: Record<string, ParamSpec>, values: Record<string, string>): string
export function continueCommand(runId: string): string
export function retryCommand(runId: string, nodeId: string): string
```

`NewRunDialog` 里的 `initialValues` 删除，改用 `defaultValues`。`startCommand` 的双重否定
（`value !== defaultText(spec) && !(value === "" && !hasDefault)`）拆成三条平铺判断。

engine 的 `paramSpecSchema` 已禁止 `default` 与 `required: true` 同时出现（`definition/schema.ts:78-90`），
所以三种情况互斥、可以直接枚举，且**逐条等价于现有逻辑**：

```ts
/** 只为「必填」和「与默认值不同」的参数生成 `param:` 行，指令尽量短。 */
function shouldEmit(spec: ParamSpec, value: string): boolean {
  if (spec.required === true) return value !== "";            // 必填：填了才生成
  if (!Object.hasOwn(spec, "default")) return value !== "";   // 可选无默认：填了才生成
  return value !== defaultText(spec);                          // 有默认：与默认值不同才生成（清空也算）
}
```

第三条保留了现有边界：把有默认值的可选参数清空，仍会生成 `param: key=`（显式覆盖为空串）。

**（4）`status.ts` 去 JSX，区分节点与 step**

```ts
export interface StatusStyle { label: string; card: string; dot: string }
export const NODE_STATUS: Record<NodeStatus, StatusStyle>     // StepStatus ⊂ NodeStatus，step 直接复用
export const RUN_STATUS: Record<RunStatus, { label: string; badge: string }>
```

`StepStatus` 是 `NodeStatus` 的子集，step 查 `NODE_STATUS` 在类型上是安全的；问题只是名字，
所以在 `step-history.tsx` 里加一行注释说明复用，不再拆第二张表。`RunBadge` 移到 `ui/badge.tsx`，
改为通用 `Badge({ className, children })`，由调用方传 `RUN_STATUS[status]`，保持 `ui/` 不认识业务类型。

**（5）`ui/command-block.tsx`**

```tsx
export function CommandBlock({ command, workspaceRoot, disabled = false }: Props)
```

`NewRunDialog` 与 `CommandDialog` 都只剩「标题 + 提示 + `<CommandBlock>`」。

**（6）`flow-layout.ts` 纯函数**

```ts
export const END_ID = "__end__";
export interface FlowLayout { nodes: LayoutNode[]; edges: Edge[] }
export function layoutWorkflow(workflow: WorkflowDefinition): FlowLayout
```

边的生成（`buildEdges`）与 dagre 布局（`placeNodes`）拆成两个私有函数，各约 30 行。
`flow-graph.tsx` 只负责把运行状态叠加到布局结果上、配置 ReactFlow。

**（7）弹窗状态**

`CommandRequest` 已经带 `runId`，`CommandDialog` 渲染只需 `request` 与 `workspaceRoot`。
`run-detail-page.tsx` 在 `detail` 就绪后才渲染工具栏和面板，弹窗的触发者天然处在 `detail` 已存在的分支里，
条件从 `dialog && detail` 简化为 `dialog`。

## 5. 实施步骤

每步结束都能编译、能跑测试；不通过就停下，不往下压。

| 步 | 内容 | 验证 |
| --- | --- | --- |
| 1 | `cli` 加 `zod`；新增 `board-layers.test.ts`（先放宽，只锁 `contract.ts` 无 import） | `npm --prefix cli test` |
| 2 | `contract.ts`（由 `types.ts` 改名）、`errors.ts`、`workspace.ts` | typecheck + 15 用例 |
| 3 | `run/schema.ts` 换 zod，拆出 `run/read.ts`，`run/query.ts` 改纯函数 | 同上（重点：版本不兼容、快照坏、派生三组用例） |
| 4 | `workflow/schema.ts` 换 zod，`workflow/read.ts` | 同上（重点：坏文件与 id 不符被跳过） |
| 5 | `event-bus.ts` + `sse.ts`；`app.ts` 合并 `routes/`；删除旧文件；分层测试收紧到 §3.1 全表 | 同上 + 静态回退 + 通知过滤 |
| 6 | 同步 `cli/test/board.test.ts` 的 import 路径（`RunEvents` → `EventBus`、`types` → `contract`） | `npm --prefix cli run typecheck && npm --prefix cli test && npm --prefix cli run build` |
| 7 | 前端：建目录，先**只搬文件改名**，不改逻辑 | `npm --prefix board run typecheck && npm --prefix board run build` |
| 8 | 前端：`api.ts` / `hooks/` / `command.ts` / `status.ts` / `ui/` 收敛 | 同上 + 手工走查 |
| 9 | 更新 `docs/board-design.md` 第 6 节模块划分；本文档状态改为「已实施」 | —— |

前端手工走查四条路径：

1. 未安装 kora-wf 时首页提示 `kora-wf install`，「新建」按钮禁用。
2. 新建 → 切换工作流 → 改参数 → 生成的 `param:` 行符合 `docs/board-design.md` §3.5。
3. 详情页：五种状态颜色、`waiting` 显示问题、`failed` 显示原因、产物路径可复制、作废 step 灰显。
4. 执行一次 engine 写命令后页面自动刷新；重启 board 后 SSE 重连并补拉。

## 6. 回归清单

| 项 | 约束 |
| --- | --- |
| 接口 | `POST /api/overview`、`POST /api/run`、`POST /api/notify`、`GET /api/events` 的路径、方法、请求体、响应形状不变 |
| 错误码 | `not_found` 404、`invalid_input` 400、`workflow_invalid` / `run_unsupported` / `run_invalid` 422，未知异常 `internal` 500 |
| 派生 | 有效时间线、head、节点状态、visits、产物取最近一次完成，与 engine `run/query.ts` 一致 |
| 未知接口 | `/api/*` 未命中一律 404 JSON，含对已有接口使用 GET |
| 静态回退 | 仅 `Accept` 含 `text/html` 时回退 `index.html`，静态资源缺失仍 404 |
| 通知 | `workspace_root` 不一致静默 204；`run_id` 非法 400 |
| SSE | 事件名 `run-changed`，25s 心跳；前端重连后补拉一次 |
| 列表 | 工作流按 id 排序，跳过解析失败与 id 不符；run 按 `created_at` 倒序，跳过不可读的 run |
| 指令 | `param:` 只为「必填且已填」与「与默认值不同」生成；有默认值的参数被清空仍生成 `param: key=` |
| 页面 | 所有中文文案、状态颜色、布局不变 |
| 端口 | `4173` 与 `engine/src/cli/notify.ts` 保持一致 |

## 7. 已确认的决定

第 0 节的 R1–R6 是这些决定的摘要，此处记录理由与影响面，实施时按此执行，不再回头讨论。

| # | 事项 | 决定与理由 | 影响面 |
| --- | --- | --- | --- |
| R1 | `cli` 新增 `zod` | 接受 `zod ^4.6.7`，与 engine 同版本。engine 已用它校验同一份 `run.json`，board 手写校验是更脆的重复实现 | `cli/package.json`、`run/schema.ts`、`workflow/schema.ts`、`app.ts` 的请求体校验；仅服务端依赖，不进前端产物 |
| R2 | 组件导出名 | 只改 `RunList` → `RunListPage`、`RunDetailView` → `RunDetailPage`；文件名改中划线，其余导出名（`NodePanel`、`FlowGraph`、`Modal`、`CopyButton` 等）保持 PascalCase | `app.tsx` 路由表、两个页面文件 |
| R3 | 契约共享方式 | 不抽共享包，维持 `docs/board-design.md` B6。跨包引用收成 `board/src/contract.ts` 一行 `export type *` | 将来要拆包只改这一行 |
| R4 | 前端测试 | 本次不引入 vitest，遵守 B5「暂不引入额外工具链」。前端验收 = typecheck + build + 第 5 节四条手工走查 | `board/package.json` 不加依赖；`command.ts`、`flow-layout.ts` 保持纯函数，便于以后单独补测 |
| R5 | 产物 `type` 校验 | 从「非 `directory` 一律当 `file`」改为 `z.enum(["file", "directory"])`，非法值报 `run_invalid`。engine 只会写这两个值，严格校验与 engine 一致 | `run/schema.ts`；`cli/test/board.test.ts` 现有用例不覆盖非法 type，无需改动 |
| R6 | 清空有默认值的参数 | 仍生成 `param: key=`（显式置空）。用户清空即显式意图，重构不改行为 | `command.ts` 的 `shouldEmit` 第三条分支 |
